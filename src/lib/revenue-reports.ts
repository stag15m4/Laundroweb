import { inRange, type DateRange } from "./report-periods";
import { reportPeriodFromId } from "./fascardReportPeriods";

export type RevenueEntry = { id: string; date: string; amount: string; source: string; collectionId: string | null };
export type UtilityBill = { type: string; billingPeriodEnd: string; cost: string; usageAmount: string };
export type Expense = { date: string; amount: string; category: string };
export type CashDeposit = { date: string; amount: string };
export type ChangerLog = { date: string; amount: string };

export type CardDeposit = { postedDate: string | null; amount: string | number };
export type CardReceipt = { date: string; amount: string | number };

export function reportRevenue(entries: RevenueEntry[]) {
  return entries.filter(entry => !reportPeriodFromId(entry.id));
}

export function postedCardReceipts(deposits: CardDeposit[]): CardReceipt[] {
  return deposits.flatMap(deposit => deposit.postedDate
    ? [{ date: deposit.postedDate, amount: deposit.amount }]
    : []);
}

export function sumInRange(records: { date: string; amount: string | number }[], range: DateRange): number {
  return records.filter((r) => inRange(r.date, range)).reduce((s, r) => s + Number(r.amount), 0);
}

export type Metrics = {
  grossRevenue: number;
  coinRevenue: number;
  cardRevenue: number;
  vendingRevenue: number;
  expenses: number;
  utilities: number;
  netProfit: number;
  collections: number;
  deposits: number;
};

export function computeMetrics(
  range: DateRange,
  revenue: RevenueEntry[],
  expenses: Expense[],
  utilities: UtilityBill[],
  deposits: CashDeposit[],
  cardDeposits: CardReceipt[]
): Metrics {
  const inPeriod = revenue.filter((r) => inRange(r.date, range));
  const postedTotal = sumInRange(cardDeposits, range);
  const grossRevenue = postedTotal + inPeriod.reduce((s, r) => s + Number(r.amount), 0);
  const coinRevenue = inPeriod.filter((r) => r.source === "COIN").reduce((s, r) => s + Number(r.amount), 0);
  const cardRevenue = postedTotal + inPeriod.filter((r) => r.source === "CARD").reduce((s, r) => s + Number(r.amount), 0);
  const vendingRevenue = inPeriod.filter((r) => r.source === "VENDING").reduce((s, r) => s + Number(r.amount), 0);
  const expensesTotal = sumInRange(expenses, range);
  const utilitiesTotal = sumInRange(
    utilities.map((u) => ({ date: u.billingPeriodEnd, amount: u.cost })),
    range
  );
  const depositsTotal = sumInRange(deposits, range);

  const collectionIds = new Set(inPeriod.filter((r) => r.collectionId).map((r) => r.collectionId));
  const singles = inPeriod.filter((r) => !r.collectionId).length;

  return {
    grossRevenue,
    coinRevenue,
    cardRevenue,
    vendingRevenue,
    expenses: expensesTotal,
    utilities: utilitiesTotal,
    netProfit: grossRevenue - expensesTotal - utilitiesTotal,
    collections: collectionIds.size + singles,
    deposits: depositsTotal,
  };
}

