import { moneySum } from "./money";
import { utilityReportingDate } from "./invoice-dates";
import { inRange, invoiceInRange, type DateRange } from "./report-periods";
import { reportPeriodFromId } from "./fascardReportPeriods";

export type RevenueEntry = { id: string; date: string; amount: string; source: string; collectionId: string | null; machineType?: string | null; machine?: { type?: string | null } | null };
export type UtilityBill = { type: string; billingPeriodEnd: string; dueDate?: string | null; cost: string; usageAmount: string };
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
  return moneySum(records.filter((r) => inRange(r.date, range)).map(r => r.amount));
}

export function utilityBillsInRange(utilities: UtilityBill[], range: DateRange): UtilityBill[] {
  return utilities.filter(u => invoiceInRange(utilityReportingDate(u), range));
}

export type Metrics = {
  grossRevenue: number;
  coinRevenue: number;
  cardRevenue: number;
  vendingRevenue: number;
  serviceRevenue: number;
  otherRevenue: number;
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
  const grossRevenue = moneySum([postedTotal, ...inPeriod.map(r => r.amount)]);
  const coinRevenue = moneySum(inPeriod.filter(r => r.source === "COIN").map(r => r.amount));
  const cardRevenue = moneySum([postedTotal, ...inPeriod.filter(r => r.source === "CARD").map(r => r.amount)]);
  const vendingRevenue = moneySum(inPeriod.filter(r => r.source === "VENDING").map(r => r.amount));
  const expensesTotal = moneySum(expenses.filter(e => invoiceInRange(e.date, range)).map(e => e.amount));
  const utilitiesTotal = moneySum(utilityBillsInRange(utilities, range).map(u => u.cost));
  const depositsTotal = sumInRange(deposits, range);

  const collections = inPeriod.filter(r => !["WDF", "LINEN"].includes(r.source));
  const collectionIds = new Set(collections.filter((r) => r.collectionId).map((r) => r.collectionId));
  const singles = collections.filter((r) => !r.collectionId).length;

  return {
    grossRevenue,
    coinRevenue,
    cardRevenue,
    vendingRevenue,
    serviceRevenue: moneySum(inPeriod.filter(r => ["WDF", "LINEN"].includes(r.source)).map(r => r.amount)),
    otherRevenue: moneySum(inPeriod.filter(r => !["COIN", "CARD", "VENDING", "WDF", "LINEN"].includes(r.source)).map(r => r.amount)),
    expenses: expensesTotal,
    utilities: utilitiesTotal,
    netProfit: moneySum([grossRevenue, -expensesTotal, -utilitiesTotal]),
    collections: collectionIds.size + singles,
    deposits: depositsTotal,
  };
}

