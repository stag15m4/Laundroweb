import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { businessDay, businessDayStart } from "@/lib/business-calendar";
import { invoiceDay } from "@/lib/invoice-dates";
import { reportPeriodFromId } from "@/lib/fascardReportPeriods";
import { filingPeriod, type TaxSources } from "@/lib/sales-tax";

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session || (session.user as { role?: string }).role !== "OWNER") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const month = req.nextUrl.searchParams.get("month") ?? "";
  const frequency = req.nextUrl.searchParams.get("frequency");
  if (frequency !== "month" && frequency !== "quarter") return NextResponse.json({ error: "Select monthly or quarterly." }, { status: 400 });
  let period;
  try { period = filingPeriod(month, frequency); } catch { return NextResponse.json({ error: "Invalid filing month." }, { status: 400 }); }
  const { start, end } = period;
  if (start < "2026-07-01" || start > businessDay()) return NextResponse.json({ error: "Choose a filing period from July 2026 through today." }, { status: 400 });
  const range = { gte: businessDayStart(start), lt: businessDayStart(end) };
  try {
    const [revenue, deposits, payments] = await prisma.$transaction([
      prisma.revenueEntry.findMany({ where: { OR: [
        { date: { gte: new Date(start + "T00:00:00Z"), lt: range.lt } },
        { id: { startsWith: "fascard-period-" } }, { id: { startsWith: "fascard-daily-" } },
      ] }, include: { machine: { select: { type: true } } }, orderBy: { date: "asc" } }),
      prisma.cardDeposit.findMany({ where: { OR: [{ postedDate: range }, { postedDate: null, observedDate: range }] } }),
      prisma.wdfPayment.findMany({ where: { createdAt: range, voidedAt: null }, include: { order: { select: { number: true, fulfillment: true, serviceLocation: true, taxRateBps: true } } }, orderBy: { createdAt: "asc" } }),
    ]);
    const data: TaxSources = { start, end, coin: 0, cardReports: 0, cardDeposits: 0, pendingCard: 0, vending: 0, other: 0, partialReports: [], services: [], entries: [] };
    for (const row of revenue) {
      const report = reportPeriodFromId(row.id);
      const date = invoiceDay(row.date);
      const amount = Math.round(Number(row.amount) * 100);
      if (report) {
        if (report.end < start || report.start >= end) continue;
        if (report.start < start || report.end >= end) {
          data.partialReports.push(report.start + " – " + report.end);
          data.entries.push({ id: row.id, date, kind: "Overlaps period; excluded", amount, note: row.notes ?? "" });
          continue;
        }
        data.cardReports += amount;
      } else {
        if (date < start || date >= end) continue;
        const type = row.machine?.type ?? row.machineType;
        if (row.source === "COIN" && (type === "WASHER" || type === "DRYER")) data.coin += amount;
        else if (row.source === "VENDING") data.vending += amount;
        else data.other += amount;
      }
      data.entries.push({ id: row.id, date, kind: report ? "FasCard sales report" : row.source, amount, note: row.notes ?? "" });
    }
    for (const row of deposits) {
      const amount = Math.round(Number(row.amount) * 100);
      if (row.postedDate) data.cardDeposits += amount; else data.pendingCard += amount;
      data.entries.push({ id: row.id, date: businessDay(row.postedDate ?? row.observedDate), kind: row.postedDate ? "Posted settlement (reference only)" : "Pending settlement (reference only)", amount, note: row.reference ?? "" });
    }
    const groups = new Map<string, TaxSources["services"][number]>();
    for (const p of payments) {
      const loc = p.order.serviceLocation;
      const county = p.order.fulfillment === "PICKUP" ? "Sampson County" :
        loc && typeof loc === "object" && !Array.isArray(loc) && loc.state === "NC" && typeof loc.county === "string" ? loc.county : "Unverified location";
      const group = groups.get(county) ?? { county, amount: 0, wdf: 0, linen: 0, tax: 0, legacyGross: 0 };
      const net = p.amountCents - p.salesTaxCents;
      group.amount += net; group.tax += p.salesTaxCents;
      if (p.order.taxRateBps === null) group.legacyGross += p.amountCents;
      group[p.order.fulfillment === "LINEN" ? "linen" : "wdf"] += net;
      groups.set(county, group);
      data.entries.push({ id: p.id, date: businessDay(p.createdAt), kind: p.order.fulfillment === "LINEN" ? "Linen payment" : "WDF payment", amount: net, gross: p.amountCents, salesTax: p.salesTaxCents, taxRateBps: p.order.taxRateBps, note: "Invoice #" + p.order.number + " · " + county });
    }
    data.services = [...groups.values()];
    return NextResponse.json(data, { headers: { "Cache-Control": "no-store" } });
  } catch { return NextResponse.json({ error: "Could not load tax source records. No totals were generated." }, { status: 500 }); }
}
