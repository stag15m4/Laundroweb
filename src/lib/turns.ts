import { moneySum } from "./money";
import { machineType } from "./card-allocation";
import { cardAllocationForRange } from "./card-allocation-server";
import { businessDay, businessDayStart, nextBusinessDay } from "./business-calendar";
import { reportPeriodFromId } from "./fascardReportPeriods";
import { prisma } from "@/lib/prisma";
/**
 * Turns per day — how many times the average washer runs in a day.
 *
 *   TPD = washer cycles ÷ (washers × days)
 *
 * All washer turns are estimated from recorded washer revenue and average vend price.
 * Posted FasCard receipts use the preceding 30 days' coin revenue mix.
 *
 * Dryers are excluded on purpose, measured or not. A turn is a visit, and
 * the wash is what brings someone in; counting dryer cycles as turns
 * double-counts the trip.
 *
 * Pulled out of the turns KPI route so the cost-per-load KPI can reuse the
 * exact same computation for the current month's run rate, rather than
 * re-deriving it (or making a server-to-server HTTP call to itself).
 */

const WEAK = 2;
const HEALTHY = 4;
const AT_CAPACITY = 6;

export const TURNS_THRESHOLDS = { weak: WEAK, healthy: HEALTHY, atCapacity: AT_CAPACITY };

/** Cycle price columns on a washer pricing record. */
const CYCLE_KEYS = ["ats1", "ats2", "ats3", "ats4", "ats5", "ats6"] as const;

export type TurnsResult = {
  month: string;
  turnsPerDay: number | null;
  band: "low" | "building" | "healthy" | "at-capacity" | null;
  thresholds: typeof TURNS_THRESHOLDS;
  totalWasherCount: number;
  days: number;
  daysInMonth: number;
  partialMonth: boolean;
  measured: {
    washerCount: number;
    turns: number | null;
    error: string | null;
    diagnostics: null;
  };
  estimated: {
    washerCount: number;
    washerRevenue: number;
    recordedWasherRevenue: number;
    cardWasherRevenue: number;
    cardDryerRevenue: number;
    unallocatedCardRevenue: number;
    ambiguousRevenue: number;
    totalRevenue: number;
    unattributedRevenue: number;
    assumedVend: number | null;
    pricedWashers: number;
    estimatedTurns: number | null;
  };
  unavailableReason: string | null;
};

/** `business.openDate` setting, `YYYY-MM-DD`. Null if never set. */
export async function openDate(): Promise<Date | null> {
  const setting = await prisma.setting.findUnique({ where: { key: "business.openDate" } });
  if (!setting || !/^\d{4}-\d{2}-\d{2}$/.test(setting.value)) return null;
  return businessDayStart(setting.value);
}

export function monthRange(month: string | null, opened: Date | null, now = new Date()) {
  const label = month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? month : businessDay(now).slice(0, 7);
  const [year, mon] = label.split("-").map(Number);
  const firstDay = label + "-01";
  const endDay = new Date(Date.UTC(year, mon, 1, 12)).toISOString().slice(0, 10);
  const effectiveDay = opened && businessDay(opened) > firstDay ? businessDay(opened) : firstDay;
  const start = businessDayStart(effectiveDay);
  const end = businessDayStart(endDay);
  const today = businessDay(now);
  if (effectiveDay >= endDay || effectiveDay > today) {
    return { start, end, label, days: 0, daysInMonth: 0, partial: true, notYetOpen: true };
  }
  const countDays = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
  const daysInMonth = countDays(effectiveDay, endDay);
  const days = Math.min(daysInMonth, countDays(effectiveDay, nextBusinessDay(today)));
  return { start, end, label, days, daysInMonth, partial: days < daysInMonth, notYetOpen: false };
}

export async function computeTurns(month: string | null): Promise<TurnsResult> {
  const { start, end, label, days, daysInMonth, partial, notYetOpen } = monthRange(month, await openDate());

  if (notYetOpen) {
    return {
      month: label,
      turnsPerDay: null,
      band: null,
      thresholds: TURNS_THRESHOLDS,
      totalWasherCount: 0,
      days,
      daysInMonth,
      partialMonth: partial,
      measured: { washerCount: 0, turns: null, error: null, diagnostics: null },
      estimated: {
        washerCount: 0,
        washerRevenue: 0,
        recordedWasherRevenue: 0,
        cardWasherRevenue: 0,
        cardDryerRevenue: 0,
        unallocatedCardRevenue: 0,
        ambiguousRevenue: 0,
        totalRevenue: 0,
        unattributedRevenue: 0,
        assumedVend: null,
        pricedWashers: 0,
        estimatedTurns: null,
      },
      unavailableReason: "Not open yet this month.",
    };
  }

  const [washers, entries, pricing, allocation] = await Promise.all([
    prisma.machine.findMany({
      where: { type: "WASHER", status: { not: "RETIRED" } },
      select: { id: true, model: true },
    }),
    prisma.revenueEntry.findMany({
      where: { date: { gte: start, lt: end } },
      select: {
        id: true,
        date: true,
        source: true,
        amount: true,
        machineType: true,
        machine: { select: { id: true, type: true } },
      },
    }),
    prisma.machineModelPricing.findMany({ where: { machineType: "WASHER" } }),
    cardAllocationForRange(start, end),
  ]);

  const totalWasherCount = washers.length;
  const priceByModel = new Map<string, number>();
  for (const record of pricing) {
    const values = CYCLE_KEYS.map((key) => Number((record as Record<string, unknown>)[key]))
      .filter((n) => Number.isFinite(n) && n > 0);
    if (values.length > 0) {
      priceByModel.set(record.modelNumber, values.reduce((a, b) => a + b, 0) / values.length);
    }
  }

  const pricedUnmapped = washers.filter((w) => w.model && priceByModel.has(w.model));
  const assumedVend =
    pricedUnmapped.length > 0
      ? pricedUnmapped.reduce((sum, w) => sum + priceByModel.get(w.model!)!, 0) / pricedUnmapped.length
      : null;

  let recordedWasherRevenue = 0;
  let totalRevenue = moneySum(Object.values(allocation));
  let unattributed = allocation.unallocated;

  for (const entry of entries) {
    if (entry.date < start || reportPeriodFromId(entry.id)) continue;
    const amount = Number(entry.amount);
    totalRevenue = moneySum([totalRevenue, amount]);
    const type = machineType({ ...entry, amount });
    if (type === "WASHER") recordedWasherRevenue = moneySum([recordedWasherRevenue, amount]);
    if (type === null) unattributed = moneySum([unattributed, amount]);
  }

  const unmappedWasherRevenue = moneySum([recordedWasherRevenue, allocation.washer]);
  const canEstimateUnmapped = washers.length === 0 || Boolean(assumedVend);
  const estimatedTurns = washers.length === 0 ? 0 : assumedVend ? unmappedWasherRevenue / assumedVend : null;

  // ── Combine ────────────────────────────────────────────────────────────
  const canCompute = totalWasherCount > 0 && canEstimateUnmapped;
  const combinedTurns = canCompute ? (estimatedTurns ?? 0) : null;
  const turnsPerDay = canCompute ? combinedTurns! / (totalWasherCount * days) : null;

  const band =
    turnsPerDay === null
      ? null
      : turnsPerDay < WEAK
      ? "low"
      : turnsPerDay < HEALTHY
      ? "building"
      : turnsPerDay < AT_CAPACITY
      ? "healthy"
      : "at-capacity";

  return {
    month: label,
    turnsPerDay,
    band,
    thresholds: TURNS_THRESHOLDS,
    totalWasherCount,
    days,
    daysInMonth,
    partialMonth: partial,
    measured: { washerCount: 0, turns: null, error: null, diagnostics: null },
    estimated: {
      washerCount: washers.length,
      washerRevenue: unmappedWasherRevenue,
      recordedWasherRevenue,
      cardWasherRevenue: allocation.washer,
      cardDryerRevenue: allocation.dryer,
      unallocatedCardRevenue: allocation.unallocated,
      ambiguousRevenue: 0,
      totalRevenue,
      unattributedRevenue: unattributed,
      assumedVend,
      pricedWashers: pricedUnmapped.length,
      estimatedTurns,
    },
    unavailableReason: canCompute
      ? null
      : totalWasherCount === 0
      ? "No active washers are recorded."
      : "No washer cycle prices are configured under Equipment → Pricing.",
  };
}
