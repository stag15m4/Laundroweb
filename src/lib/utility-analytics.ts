import { invoiceDay } from "./invoice-dates";
import { businessDay } from "./business-calendar";
import { normalizeUsageUnit } from "./utility-units";

const DAY_MS = 86_400_000;
const GALLONS_PER_CUBIC_FOOT = 7.48051948;
export const UTILITY_ANOMALY_PERCENT = 25;
export const UTILITY_WATCH_PERCENT = 10;
export const WATER_ANOMALY_PERCENT = UTILITY_ANOMALY_PERCENT;
export const WATER_WATCH_PERCENT = UTILITY_WATCH_PERCENT;

export type AnalyticsBill = {
  id: string; type: string; billingPeriodStart: string; billingPeriodEnd: string;
  usageAmount: string | number; usageUnit: string; cost: string | number;
  provider?: string | null; accountNumber?: string | null;
};
export type Receipt = { date: string; amount: string | number };
export type UtilityPoint = {
  id: string; version: string; start: string; end: string; days: number; amount: number;
  unit: string; daily: number; cost: number; costPerUnit: number | null;
  receipts: number | null; per100: number | null;
};
export type UtilitySeries = {
  key: string; type: string; unit: string; provider: string | null;
  accountSuffix: string | null; points: UtilityPoint[]; excludedOverlaps: number; latestExcluded: boolean;
};

export function gallons(amount: number, unit: string): number | null {
  if (!Number.isFinite(amount) || amount < 0) return null;
  if (unit === "gal") return amount;
  if (unit === "ft³") return amount * GALLONS_PER_CUBIC_FOOT;
  if (unit === "CCF" || unit === "HCF") return amount * 100 * GALLONS_PER_CUBIC_FOOT;
  return null;
}

export function normalizeConsumption(type: string, amount: number, rawUnit: string) {
  if (!Number.isFinite(amount) || amount < 0) return null;
  const unit = normalizeUsageUnit(type, rawUnit);
  if (!unit) return null;
  if (type === "WATER" || type === "SEWER") {
    const value = gallons(amount, unit);
    return value === null ? null : { amount: value, unit: "gal" };
  }
  // Gas volume is not energy. Never infer therms without the bill's heat factor.
  if (type === "GAS" && unit === "MCF") return { amount: amount * 10, unit: "CCF" };
  return { amount, unit: unit === "Therm" ? "therms" : unit };
}

export function billPoint(bill: AnalyticsBill, receipts: Receipt[] | null = null): UtilityPoint | null {
  let start: string, end: string;
  try { start = invoiceDay(bill.billingPeriodStart); end = invoiceDay(bill.billingPeriodEnd); }
  catch { return null; }
  const days = (Date.parse(end) - Date.parse(start)) / DAY_MS;
  const normalized = normalizeConsumption(bill.type, Number(bill.usageAmount), bill.usageUnit);
  const cost = Number(bill.cost);
  if (!normalized || !Number.isInteger(days) || days <= 0 || !Number.isFinite(cost)) return null;
  // Receipt dates are the recorded cash/settlement dates, not exact vend timestamps.
  // Use the same half-open meter-reading period as the usage denominator.
  const inPeriod = receipts?.filter(r => {
    try { const day = businessDay(r.date); return day >= start && day < end; }
    catch { return false; }
  }) ?? [];
  // No receipts is not evidence of zero activity; don't manufacture a ratio.
  const receiptTotal = receipts && inPeriod.length
    ? inPeriod.reduce((sum, r) => sum + Math.round(Number(r.amount) * 100), 0) / 100 : null;
  const usableReceipts = receiptTotal !== null && Number.isFinite(receiptTotal) && receiptTotal > 0 ? receiptTotal : null;
  const version = JSON.stringify([bill.type, bill.provider ?? "", bill.accountNumber ?? "", start, end, Number(bill.usageAmount), bill.usageUnit]);
  return { id: bill.id, version, start, end, days, amount: normalized.amount, unit: normalized.unit,
    daily: normalized.amount / days, cost, costPerUnit: normalized.amount > 0 ? cost / normalized.amount : null,
    receipts: usableReceipts, per100: usableReceipts !== null ? normalized.amount * 100 / usableReceipts : null };
}

export function utilitySeries(bills: AnalyticsBill[], receipts: Receipt[] | null = null, today = businessDay()): UtilitySeries[] {
  const groups = new Map<string, UtilitySeries>();
  const clean = (value?: string | null) => value?.trim().toLowerCase() ?? "";
  for (const bill of bills) {
    const point = billPoint(bill, receipts);
    if (!point || point.end > today) continue;
    // Keep separate accounts and gas energy/volume series separate.
    const account = clean(bill.accountNumber);
    const rawProvider = clean(bill.provider);
    // Known display-name variation; only join when the nonblank account matches.
    const clintonAlias = ["WATER", "SEWER"].includes(bill.type) && account &&
      ["city of clinton", "town of clinton"].includes(rawProvider);
    const provider = clintonAlias ? "city of clinton" : rawProvider;
    const key = JSON.stringify([bill.type, provider, account, point.unit]);
    const group = groups.get(key) ?? { key, type: bill.type, unit: point.unit,
      provider: clintonAlias ? "City of Clinton" : bill.provider ?? null,
      accountSuffix: account ? account.slice(-4) : null, points: [], excludedOverlaps: 0, latestExcluded: false };
    group.points.push(point);
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    // Exclude every ambiguous overlapping reading period (including duplicates)
    // rather than double-counting or choosing between contradictory bills.
    const all = group.points.sort((a, b) => a.start.localeCompare(b.start));
    const points = all.filter((p, i) => !all.some((q, j) => i !== j && p.start < q.end && q.start < p.end));
    group.excludedOverlaps = all.length - points.length;
    group.latestExcluded = all.some(p => !points.includes(p) && p.end >= (points.at(-1)?.end ?? ""));
    group.points = points;
  }
  return [...groups.values()].sort((a, b) => {
    const order = ["WATER", "GAS", "ELECTRIC", "SEWER"];
    return order.indexOf(a.type) - order.indexOf(b.type) || (b.points.at(-1)?.end ?? "").localeCompare(a.points.at(-1)?.end ?? "");
  });
}

export type UsageComparison = {
  latest: UtilityPoint; baselineCount: number; baselineDaily: number | null;
  deltaPercent: number | null; excessDaily: number | null; intensityDeltaPercent: number | null;
  stale: boolean; suspectWater: boolean; watchWater: boolean;
};
export function compareUsage(series: UtilitySeries, today = businessDay()): UsageComparison | null {
  const latest = series.points.at(-1);
  if (!latest) return null;
  // Recent comparable full meter periods only; gaps are not smoothed into fake data.
  const prior = series.points.slice(0, -1).filter(p => p.end <= latest.start &&
    (Date.parse(latest.start) - Date.parse(p.end)) / DAY_MS <= 120).slice(-3);
  const totalDays = prior.reduce((s, p) => s + p.days, 0);
  const totalUsage = prior.reduce((s, p) => s + p.amount, 0);
  const baselineDaily = totalDays > 0 ? totalUsage / totalDays : null;
  const deltaPercent = baselineDaily !== null && baselineDaily > 0 ? 100 * (latest.daily / baselineDaily - 1) : null;
  const excessDaily = baselineDaily !== null ? Math.max(0, latest.daily - baselineDaily) : null;
  const priorReceipts = prior.every(p => p.receipts !== null) ? prior.reduce((s, p) => s + (p.receipts ?? 0), 0) : 0;
  const baselineIntensity = priorReceipts > 0 ? 100 * totalUsage / priorReceipts : null;
  const intensityDeltaPercent = baselineIntensity !== null && baselineIntensity > 0 && latest.per100 !== null
    ? 100 * (latest.per100 / baselineIntensity - 1) : null;
  const stale = (Date.parse(today) - Date.parse(latest.end)) / DAY_MS > 45;
  // This is a screening rule, not a leak diagnosis: growth, seasonality and
  // estimated meter reads can all move the consumption baseline.
  const suspectWater = series.type === "WATER" && (deltaPercent !== null && deltaPercent >= WATER_ANOMALY_PERCENT ||
    baselineDaily === 0 && latest.daily > 0);
  const watchWater = series.type === "WATER" && !suspectWater && deltaPercent !== null && deltaPercent >= WATER_WATCH_PERCENT;
  return { latest, baselineCount: prior.length, baselineDaily, deltaPercent, excessDaily, intensityDeltaPercent, stale, suspectWater, watchWater };
}


/** Pair sewer charges only with a unique water bill for the same provider,
 * identifiable account and exact service period. Never add sewer volume. */
export function matchedSewerCost(bills: AnalyticsBill[], waterId: string): number | null {
  const water = bills.find(b => b.id === waterId && b.type === "WATER");
  if (!water) return null;
  const point = billPoint(water);
  if (!point) return null;
  const account = water.accountNumber?.trim().toLowerCase();
  const provider = (b: AnalyticsBill) => {
    const name = b.provider?.trim().toLowerCase() ?? "";
    return account && ["city of clinton", "town of clinton"].includes(name) ? "city of clinton" : name;
  };
  if (!provider(water)) return null;
  const matches = bills.filter(b => {
    if ((b.accountNumber?.trim().toLowerCase() || "") !== (account || "") || provider(b) !== provider(water)) return false;
    try { return invoiceDay(b.billingPeriodStart) === point.start && invoiceDay(b.billingPeriodEnd) === point.end; }
    catch { return false; }
  });
  if (matches.filter(b => b.type === "WATER").length !== 1) return null;
  const sewer = matches.filter(b => b.type === "SEWER");
  if (sewer.length !== 1 || !Number.isFinite(Number(sewer[0].cost)) || Number(sewer[0].cost) < 0) return null;
  return Number(sewer[0].cost);
}
