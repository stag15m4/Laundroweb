import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { verifyAlfredToken, alfredUnauthorized } from "@/lib/alfred-auth";
import { alfredError, consumeProposal, createProposal, PROPOSAL_TTL_SECONDS } from "@/lib/alfred-write";
import { checkDeposits, DepositError, depositSummary, listDeposits, parseDeposits, writeDeposits } from "@/lib/card-deposits";

const RESOURCE = "card-deposits";
function failure(error: unknown) {
  if (error instanceof DepositError) return alfredError(error.status, "deposit_conflict", error.message, error.candidates ? { candidates: error.candidates } : undefined);
  if (error instanceof Prisma.PrismaClientKnownRequestError && ["P2002", "P2034"].includes(error.code)) return alfredError(409, "deposit_conflict", "The ledger changed concurrently. Reload and propose again.");
  return alfredError(500, "deposit_error", "Could not access the card deposit ledger.");
}

export async function GET(req: NextRequest) {
  if (!verifyAlfredToken(req)) return alfredUnauthorized();
  try { return NextResponse.json({ message: "FasCard bank deposits retrieved.", ...await listDeposits(prisma, req.nextUrl.searchParams.get("from"), req.nextUrl.searchParams.get("to")) }); }
  catch (error) { return failure(error); }
}

export async function POST(req: NextRequest) {
  if (!verifyAlfredToken(req)) return alfredUnauthorized();
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) return alfredError(400, "invalid_json", "Send a JSON object.");
  try {
    if ("confirmationToken" in body) {
      if (Object.keys(body).length !== 1) return alfredError(400, "invalid_confirmation", "Send only confirmationToken to confirm.");
      return await prisma.$transaction(async tx => {
        const claim = await consumeProposal(RESOURCE, body.confirmationToken, tx);
        if (!claim.ok) return claim.response;
        const records = await writeDeposits(tx, parseDeposits({ deposits: claim.payload }));
        return NextResponse.json({ status: "confirmed", message: "Card deposits recorded.", recordIds: records.map(r => r.id), records, summary: claim.summary });
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    }
    const deposits = parseDeposits(body);
    await checkDeposits(prisma, deposits);
    const summary = depositSummary(deposits);
    const { confirmationToken } = await createProposal(RESOURCE, deposits, summary);
    return NextResponse.json({ status: "proposed", message: summary, summary, confirmationToken, expiresInSeconds: PROPOSAL_TTL_SECONDS });
  } catch (error) { return failure(error); }
}
