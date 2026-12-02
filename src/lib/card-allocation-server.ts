import { prisma } from "./prisma";
import { businessDay, businessDayStart } from "./business-calendar";
import { allocateCardReceipts, shiftBusinessDay, summarizeCardAllocation } from "./card-allocation";

export async function cardAllocationForRange(start: Date, end: Date) {
  const [entries, deposits] = await Promise.all([
    prisma.revenueEntry.findMany({
      where: { source: "COIN", date: { gte: businessDayStart(shiftBusinessDay(businessDay(start), -30)), lt: end } },
      select: { id: true, date: true, amount: true, source: true, machineType: true, machine: { select: { type: true } } },
    }),
    prisma.cardDeposit.findMany({ where: { postedDate: { gte: start, lt: end } }, select: { postedDate: true, amount: true } }),
  ]);
  return summarizeCardAllocation(allocateCardReceipts(entries.map(e => ({ ...e, amount: Number(e.amount) })),
    deposits.flatMap(d => d.postedDate ? [{ date: d.postedDate, amount: Number(d.amount) }] : [])));
}
