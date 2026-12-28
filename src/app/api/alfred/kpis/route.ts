import { invoiceRangeWhere, utilityReportingRangeWhere } from "@/lib/invoice-dates";
import { serviceReceipts } from "@/lib/service-receipts";
import { businessDay, businessMonthRange } from "@/lib/business-calendar";
import { moneySum } from "@/lib/money";
import { cardAllocationForRange } from "@/lib/card-allocation-server";
import { generateDueRecurringExpenses } from "@/lib/recurringExpenses";
import { NextRequest, NextResponse } from "next/server";
import { verifyAlfredToken, alfredUnauthorized } from "@/lib/alfred-auth";
import { prisma } from "@/lib/prisma";

function parseMonthRange(month: string | null) {
  const label = month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? month : businessDay().slice(0, 7);
  const { gte: start, lt: end } = businessMonthRange(new Date(label + "-15T12:00:00Z"));
  return { start, end, label };
}

export async function GET(req: NextRequest) {
  if (!verifyAlfredToken(req)) return alfredUnauthorized();

  const { start, end, label } = parseMonthRange(req.nextUrl.searchParams.get("month"));

  await generateDueRecurringExpenses();
  const revenueWhere = { date: { gte: start, lt: end }, NOT: [{ id: { startsWith: "fascard-daily-" } }, { id: { startsWith: "fascard-period-" } }] };
  const [
    cards, services, revTotal, revBySource,
    utilTotal, utilByType,
    expTotal, expByCategory,
    maintTotal, maintCount,
    machineStatuses, cardAllocation,
  ] = await Promise.all([
    prisma.cardDeposit.aggregate({ where: { postedDate: { gte: start, lt: end } }, _sum: { amount: true } }),
    serviceReceipts({ gte: start, lt: end }),
    prisma.revenueEntry.aggregate({
      where: revenueWhere,
      _sum: { amount: true },
    }),
    prisma.revenueEntry.groupBy({
      by: ["source"],
      where: revenueWhere,
      _sum: { amount: true },
    }),
    prisma.utilityBill.aggregate({
      where: utilityReportingRangeWhere(start, end),
      _sum: { cost: true },
    }),
    prisma.utilityBill.groupBy({
      by: ["type"],
      where: utilityReportingRangeWhere(start, end),
      _sum: { cost: true },
    }),
    prisma.expense.aggregate({
      where: invoiceRangeWhere("date", start, end),
      _sum: { amount: true },
    }),
    prisma.expense.groupBy({
      by: ["category"],
      where: invoiceRangeWhere("date", start, end),
      _sum: { amount: true },
    }),
    prisma.maintenanceLog.aggregate({
      where: { date: { gte: start, lt: end } },
      _sum: { cost: true },
    }),
    prisma.maintenanceLog.count({ where: { date: { gte: start, lt: end } } }),
    prisma.machine.groupBy({ by: ["status"], _count: { id: true } }),
    cardAllocationForRange(start, end),
  ]);

  const revenue = moneySum([Number(revTotal._sum.amount ?? 0), Number(cards._sum.amount ?? 0), ...services.map(p => p.amount)]);
  const bySource = Object.fromEntries(revBySource.map(r => [r.source, Number(r._sum.amount ?? 0)]));
  bySource.CARD = moneySum([bySource.CARD ?? 0, Number(cards._sum.amount ?? 0)]);
  for (const source of ["WDF", "LINEN"]) bySource[source] = moneySum(services.filter(p => p.source === source).map(p => p.amount));
  const utilities = Number(utilTotal._sum.cost ?? 0);
  const expenses = Number(expTotal._sum.amount ?? 0);
  const maintenance = Number(maintTotal._sum.cost ?? 0);

  return NextResponse.json({
    month: label,
    revenue: {
      total: revenue,
      bySource,
      estimatedFasCardAllocation: { ...cardAllocation, method: "Store coin washer/dryer revenue over the 30 completed days preceding each posted deposit; already included in CARD revenue." },
    },
    utilities: {
      total: utilities,
      dateBasis: "dueDate, falling back to billingPeriodEnd when absent; includes unpaid bills due within the month",
      byType: Object.fromEntries(
        utilByType.map(u => [u.type, Number(u._sum.cost ?? 0)])
      ),
    },
    expenses: {
      total: expenses,
      byCategory: Object.fromEntries(
        expByCategory.map(e => [e.category, Number(e._sum.amount ?? 0)])
      ),
    },
    maintenance: { total: maintenance, count: maintCount },
    netIncome: moneySum([revenue, -utilities, -expenses]),
    machines: Object.fromEntries(machineStatuses.map(s => [s.status, s._count.id])),
  });
}
