import { NextRequest, NextResponse } from "next/server";
import { verifyAlfredToken, alfredUnauthorized } from "@/lib/alfred-auth";
import { alfredError } from "@/lib/alfred-write";
import { prisma } from "@/lib/prisma";
import { businessDay } from "@/lib/business-calendar";
import { serviceReceipts } from "@/lib/service-receipts";
import { reportPeriodFromId } from "@/lib/fascardReportPeriods";
import { utilitySeries, matchedSewerCost, type Receipt, type UtilityPoint } from "@/lib/utility-analytics";
import { evaluateUtility } from "@/lib/utility-investigations";

export const dynamic = "force-dynamic";

// Read-only: the dashboard and Alfred use the same calculation and review log.
export async function GET(req: NextRequest) {
  if (!verifyAlfredToken(req)) return alfredUnauthorized();
  const type = req.nextUrl.searchParams.get("type");
  if (type && !["WATER", "GAS", "ELECTRIC"].includes(type)) {
    return alfredError(400, "invalid_type", "Choose WATER, GAS or ELECTRIC; sewer charges are linked to water.");
  }
  try {
    const [rows, reviewRows] = await Promise.all([
      prisma.utilityBill.findMany({ orderBy: { billingPeriodEnd: "desc" } }),
      prisma.utilityBillReview.findMany({ orderBy: [{ createdAt: "desc" }, { id: "desc" }] }),
    ]);
    const bills = rows.map(b => ({ ...b, billingPeriodStart: b.billingPeriodStart.toISOString(),
      billingPeriodEnd: b.billingPeriodEnd.toISOString(), usageAmount: Number(b.usageAmount), cost: Number(b.cost) }));
    const reviews = reviewRows.map(r => ({ ...r, createdAt: r.createdAt.toISOString() }));
    // Consumption remains available if a receipt feed is temporarily unavailable.
    let receipts: Receipt[] | null = null;
    try {
      const [entries, cards, service] = await Promise.all([
        prisma.revenueEntry.findMany({ select: { id: true, date: true, amount: true } }),
        prisma.cardDeposit.findMany({ where: { postedDate: { not: null } }, select: { postedDate: true, amount: true } }),
        serviceReceipts(),
      ]);
      receipts = [
        ...entries.filter(r => !reportPeriodFromId(r.id)).map(r => ({ date: r.date.toISOString(), amount: Number(r.amount) })),
        ...cards.flatMap(r => r.postedDate ? [{ date: r.postedDate.toISOString(), amount: Number(r.amount) }] : []),
        ...service.map(r => ({ date: new Date(r.date).toISOString(), amount: Number(r.amount) })),
      ];
    } catch { /* explicitly report unavailable ratios below */ }
    const today = businessDay();
    const summarizePoint = ({ version: _version, ...p }: UtilityPoint) => p;
    const series = utilitySeries(bills, receipts, today).filter(s => ["WATER", "GAS", "ELECTRIC"].includes(s.type) && (!type || s.type === type))
      .map(s => {
        const e = evaluateUtility(s, reviews, today);
        const latest = e.comparison?.latest;
        const sewerCost = s.type === "WATER" && latest ? matchedSewerCost(bills, latest.id) : null;
        const finding = (f: typeof e.findings[number]) => ({
          ...f, first: summarizePoint(f.first), latest: summarizePoint(f.latest),
          closedBy: f.closedBy ? summarizePoint(f.closedBy) : null,
          review: f.review ? { decision: f.review.decision, note: f.review.note, createdAt: f.review.createdAt } : null,
        });
        return {
          type: s.type, provider: s.provider, accountSuffix: s.accountSuffix, unit: s.unit,
          baselineReady: e.baselineReady, needsNewBill: e.needsBill, excludedOverlaps: s.excludedOverlaps,
          points: s.points.slice(-12).map(summarizePoint),
          comparison: e.comparison ? { ...e.comparison, latest: summarizePoint(e.comparison.latest) } : null,
          currentException: e.current ? finding(e.current) : null,
          investigationHistory: e.findings.slice(-12).map(finding),
          latestReview: e.latestReview ? { decision: e.latestReview.decision, note: e.latestReview.note, createdAt: e.latestReview.createdAt } : null,
          relatedSewerCost: sewerCost,
          combinedWaterSewerCost: sewerCost !== null && latest ? sewerCost + latest.cost : null,
          sewerPercentOfWaterCost: sewerCost !== null && latest && latest.cost > 0 ? 100 * sewerCost / latest.cost : null,
        };
      });
    return NextResponse.json({
      message: "Utility performance calculated from recorded bills and review history.",
      asOf: today, receiptsAvailable: receipts !== null, series,
      interpretation: "Daily usage is normalized by billed service days; learn from complete comparable bills, not due dates. Current exceptions exclude stale or ambiguous periods. Auto-closed means later billed usage returned to the learned range, not proof of a repair. Reviewed normal bills can reset the baseline. Excluded or unresolved elevated bills do not train the baseline. Sewer is a related cost, not additional water volume. Receipt ratios are proxies, not machine counts; seasonal and operational changes may explain variance.",
    }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return alfredError(500, "utility_analytics_unavailable", "Could not load utility analytics. Please try again.");
  }
}
