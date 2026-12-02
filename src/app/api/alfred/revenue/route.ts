import { serviceReceipts } from "@/lib/service-receipts";
import { reportPeriodFromId } from "@/lib/fascardReportPeriods";
import { NextRequest, NextResponse } from "next/server";
import { verifyAlfredToken, alfredUnauthorized } from "@/lib/alfred-auth";
import { alfredError } from "@/lib/alfred-write";
import { alfredDateRange } from "@/lib/alfred-dates";
import { prisma } from "@/lib/prisma";
import { RevenueSource } from "@prisma/client";

export async function GET(req: NextRequest) {
  if (!verifyAlfredToken(req)) return alfredUnauthorized();

  const p = req.nextUrl.searchParams;
  const from = p.get("from");
  const to = p.get("to");
  const source = p.get("source") as RevenueSource | "WDF" | "LINEN" | null;

  const range = alfredDateRange(from, to);
  if (range === null) {
    return alfredError(400, "invalid_date", "`from` and `to` must be valid dates, e.g. 2026-10-26.");
  }

  if (source && ![...Object.values(RevenueSource), "WDF", "LINEN"].includes(source)) {
    return alfredError(400, "invalid_source", "Choose COIN, CARD, VENDING, OTHER, WDF, or LINEN.");
  }
  const serviceOnly = source === "WDF" || source === "LINEN";
  const entries = serviceOnly ? [] : await prisma.revenueEntry.findMany({
    where: {
      ...(range ? { date: range } : {}),
      ...(source && Object.values(RevenueSource).includes(source as RevenueSource) ? { source: source as RevenueSource } : {}),
    },
    select: {
      id: true, date: true, amount: true, source: true,
      machineId: true,
      machine: { select: { name: true, type: true } },
      notes: true, collectedBy: true,
    },
    orderBy: { date: "desc" },
  });

  const cards = !source || source === "CARD" ? await prisma.cardDeposit.findMany({ where: { postedDate: { not: null, ...range } } }) : [];
  const services = !source || serviceOnly ? (await serviceReceipts(range ?? undefined)).filter(p => !source || p.source === source) : [];
  return NextResponse.json([
    ...entries.filter(e => !reportPeriodFromId(e.id)).map(e => ({ ...e, amount: Number(e.amount) })),
    ...cards.map(d => ({ id: "deposit-" + d.id, date: d.postedDate, amount: Number(d.amount), source: "CARD", machineId: null, machine: null, notes: d.notes, collectedBy: null })),
    ...services.map(p => ({ ...p, amount: Number(p.amount) })),
  ].sort((a, b) => new Date(b.date!).getTime() - new Date(a.date!).getTime()));
}
