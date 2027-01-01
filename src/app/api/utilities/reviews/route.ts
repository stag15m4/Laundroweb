import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { billPoint } from "@/lib/utility-analytics";
import { UTILITY_REVIEW_DECISIONS, type UtilityReviewDecision } from "@/lib/utility-investigations";
import { businessDay } from "@/lib/business-calendar";

export const dynamic = "force-dynamic";
const noStore = { "Cache-Control": "no-store" };

function sameOrigin(req: NextRequest) {
  const origin = req.headers.get("origin");
  const allowed = new Set(["https://laundroweb.erwinmills.com"]);
  try { if (process.env.NEXTAUTH_URL) allowed.add(new URL(process.env.NEXTAUTH_URL).origin); } catch { /* invalid config grants no access */ }
  return !!origin && allowed.has(origin);
}

async function ownerId() {
  const session = await getServerSession(authOptions);
  const user = session?.user as { id?: string; role?: string } | undefined;
  return user?.role === "OWNER" ? user.id : null;
}
const forbidden = () => NextResponse.json({ error: "Forbidden" }, { status: 403 });

export async function GET() {
  if (!await ownerId()) return forbidden();
  const reviews = await prisma.utilityBillReview.findMany({
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { id: true, billId: true, version: true, decision: true, note: true, createdAt: true },
  });
  return NextResponse.json(reviews, { headers: noStore });
}

export async function POST(req: NextRequest) {
  const actorId = await ownerId();
  if (!actorId || !sameOrigin(req)) return forbidden();
  const body = await req.json().catch(() => null);
  if (!body || typeof body.billId !== "string" || body.billId.length > 200 || typeof body.version !== "string" || body.version.length > 2000 ||
    !UTILITY_REVIEW_DECISIONS.includes(body.decision as UtilityReviewDecision) ||
    (body.note != null && (typeof body.note !== "string" || body.note.length > 1000))) {
    return NextResponse.json({ error: "Invalid review." }, { status: 400 });
  }
  const bill = await prisma.utilityBill.findUnique({ where: { id: body.billId } });
  const point = bill && ["WATER", "GAS", "ELECTRIC"].includes(bill.type) ? billPoint({
    ...bill, billingPeriodStart: bill.billingPeriodStart.toISOString(),
    billingPeriodEnd: bill.billingPeriodEnd.toISOString(),
    usageAmount: bill.usageAmount.toString(), cost: bill.cost.toString(),
  }) : null;
  if (!point || point.end > businessDay() || point.version !== body.version) {
    return NextResponse.json({ error: "Bill has changed or is unavailable. Refresh and review again." }, { status: 409 });
  }
  if (body.decision === "NORMAL" && (point.days < 20 || point.days > 45 || point.daily <= 0)) {
    return NextResponse.json({ error: "Only a complete, positive-usage billing period can establish a normal baseline. Exclude an unusual period instead." }, { status: 400 });
  }
  const review = await prisma.utilityBillReview.create({
    data: { billId: point.id, version: point.version, decision: body.decision, note: body.note?.trim() || null, actorId },
    select: { id: true, billId: true, version: true, decision: true, note: true, createdAt: true },
  });
  return NextResponse.json(review, { status: 201, headers: noStore });
}
