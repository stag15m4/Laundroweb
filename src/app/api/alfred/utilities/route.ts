import { invoiceFilter } from "@/lib/invoice-dates";
import { NextRequest, NextResponse } from "next/server";
import { Prisma, UtilityType } from "@prisma/client";
import { verifyAlfredToken, alfredUnauthorized } from "@/lib/alfred-auth";
import {
  alfredError,
  confirmWrite,
  writeFailure,
  createProposal,
  PROPOSAL_TTL_SECONDS,
} from "@/lib/alfred-write";
import { validateUtilityBill, assertUtilityBillAvailable, writeUtilityBill, type UtilityBillPayload } from "./write";
import { alfredDateRange } from "@/lib/alfred-dates";
import { prisma } from "@/lib/prisma";

/** Ties a confirmation token to this endpoint. */
const RESOURCE = "utilities";

export async function GET(req: NextRequest) {
  if (!verifyAlfredToken(req)) return alfredUnauthorized();

  const p = req.nextUrl.searchParams;
  const from = p.get("from");
  const to = p.get("to");
  const type = p.get("type") as UtilityType | null;

  const range = alfredDateRange(from, to);
  if (range === null) {
    return alfredError(400, "invalid_date", "`from` and `to` must be valid dates, e.g. 2026-10-26.");
  }

  const bills = await prisma.utilityBill.findMany({
    where: {
      ...invoiceFilter("billingPeriodEnd", range),
      ...(type && Object.values(UtilityType).includes(type) ? { type } : {}),
    },
    orderBy: { billingPeriodEnd: "desc" },
  });

  return NextResponse.json(
    bills.map(b => ({ ...b, cost: Number(b.cost), usageAmount: Number(b.usageAmount) }))
  );
}

// ── Write: propose, then confirm ───────────────────────────────────────────

/**
 * One endpoint, two steps.
 *
 * A body without `confirmationToken` is a proposal: it is validated in full,
 * nothing is written, and a token comes back with a summary for a human to
 * approve. A body containing only `confirmationToken` performs that write.
 * The assistant therefore cannot change anything unilaterally.
 */
export async function POST(req: NextRequest) {
  if (!verifyAlfredToken(req)) return alfredUnauthorized();

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return alfredError(400, "invalid_json", "The request body could not be parsed as JSON.");
  }

  // ── Confirm ─────────────────────────────────────────────────────────────
  if (!body || typeof body !== "object" || Array.isArray(body)) return alfredError(400, "invalid_json", "Send a JSON object.");
  try {
  if ("confirmationToken" in body) {
    return confirmWrite(RESOURCE, body, async (payload, tx, summary) => {
    const bill = await writeUtilityBill(payload as UtilityBillPayload, tx);
    return NextResponse.json({
      status: "confirmed",
      message: summary,
      summary,
      utilityBillId: bill.id,
      record: { ...bill, cost: Number(bill.cost), usageAmount: Number(bill.usageAmount) },
    });
    });
  }

  // ── Propose ─────────────────────────────────────────────────────────────
  const validated = await validateUtilityBill(body);
  if (!validated.ok) return validated.response;
  await assertUtilityBillAvailable(validated.payload);

  const { confirmationToken, expiresAt } = await createProposal(
    RESOURCE,
    validated.payload as unknown as Prisma.InputJsonValue,
    validated.summary
  );

  return NextResponse.json({
    status: "proposed",
    message: validated.summary,
    summary: validated.summary,
    confirmationToken,
    expiresAt: expiresAt.toISOString(),
    expiresInSeconds: PROPOSAL_TTL_SECONDS,
    details: validated.payload,
  });
  } catch (error) { return writeFailure(error); }
}
