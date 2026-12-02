import { businessDay } from "./business-calendar";
import { reportPeriodFromId } from "./fascardReportPeriods";
import { moneySum } from "./money";

export type AllocationEntry = {
  id: string; date: Date | string; amount: number | string; source: string;
  machineType?: string | null; machine?: { type?: string | null } | null;
};
export type AllocationReceipt = { date: Date | string; amount: number | string };

export function shiftBusinessDay(day: string, days: number) {
  const date = new Date(day + "T12:00:00Z");
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function machineType(entry: AllocationEntry) {
  return entry.machine?.type ?? entry.machineType ?? null;
}

/** Each posted receipt uses the preceding 30 completed local calendar days.
 * Leave the receipt unallocated if either machine category lacks positive coin
 * revenue. Allocate the remainder to dryers so cents always reconcile.
 */
export function allocateCardReceipts<T extends AllocationReceipt>(entries: AllocationEntry[], receipts: T[]) {
  const coins = entries.filter(e => e.source === "COIN" && !reportPeriodFromId(e.id))
    .map(e => ({ day: businessDay(e.date), type: machineType(e), amount: e.amount }));
  const mixes = new Map<string, { washer: number; dryer: number }>();
  return receipts.map(receipt => {
    const day = businessDay(receipt.date);
    let mix = mixes.get(day);
    if (!mix) {
      const start = shiftBusinessDay(day, -30);
      const window = coins.filter(e => e.day >= start && e.day < day);
      mix = {
        washer: moneySum(window.filter(e => e.type === "WASHER").map(e => e.amount)),
        dryer: moneySum(window.filter(e => e.type === "DRYER").map(e => e.amount)),
      };
      mixes.set(day, mix);
    }
    const amount = moneySum([receipt.amount]);
    const eligible = mix.washer > 0 && mix.dryer > 0;
    const washer = eligible ? Math.round(Math.round(amount * 100) * mix.washer / moneySum([mix.washer, mix.dryer])) / 100 : 0;
    return { ...receipt, washer, dryer: eligible ? moneySum([amount, -washer]) : 0,
      unallocated: eligible ? 0 : amount, coinWasher: mix.washer, coinDryer: mix.dryer };
  });
}

export function summarizeCardAllocation(rows: ReturnType<typeof allocateCardReceipts>) {
  return { washer: moneySum(rows.map(r => r.washer)), dryer: moneySum(rows.map(r => r.dryer)),
    unallocated: moneySum(rows.map(r => r.unallocated)) };
}
