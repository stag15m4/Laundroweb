import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { verifyAlfredToken, alfredUnauthorized } from "@/lib/alfred-auth";
import { alfredError, consumeProposal, createProposal, PROPOSAL_TTL_SECONDS } from "@/lib/alfred-write";
import { cashBalance } from "@/lib/cash-balance";
import { businessDay } from "@/lib/business-calendar";
import { isBusinessDate } from "@/lib/fascardReportPeriods";
import { depositDate } from "@/lib/card-deposits";
import { moneySum } from "@/lib/money";

const resource = "cash-deposits";
type Deposit = { date: string; amountCents: number; bank: "108" | "109"; source: "statement" | "xero"; reference: string };

function valid(d: Deposit) {
  return isBusinessDate(d.date) && d.date >= "2026-12-15" && d.date <= businessDay() &&
    Number.isSafeInteger(d.amountCents) && d.amountCents > 0 && d.amountCents < 1e10 &&
    ["108","109"].includes(d.bank) && ["statement","xero"].includes(d.source) &&
    typeof d.reference === "string" && /^[a-z0-9_-]{1,80}$/i.test(d.reference);
}

async function check(db: Prisma.TransactionClient, d: Deposit) {
  const date = depositDate(d.date);
  const amount = d.amountCents / 100;
  const bankSourceKey = [d.source,d.bank,d.reference.toLowerCase()].join(":");
  // A statement's posting day can lag a manual entry over a weekend.
  const matches = await db.cashDeposit.findMany({
    where: { OR: [{ bankSourceKey }, { amount, date: {
      gte: new Date(+date - 4 * 86400000), lte: new Date(+date + 4 * 86400000),
    } }] }, select: { id:true, date:true, amount:true },
  });
  if (matches.length) return alfredError(409,"possible_duplicate","Possible existing cash deposit. Review these matches before recording anything.",{candidates:matches});
  const balance = await cashBalance(db);
  if (amount > balance) return alfredError(409,"insufficient_cash","Cash on hand is only $" + balance.toFixed(2) + ". Investigate the difference before recording this deposit.");
  const notes = (d.source === "xero" ? "Reconciled Xero transfer" : "Statement credit for review") + " " + d.reference;
  const bank = d.bank === "108" ? "CLW Operations" : "CLW Maintenance";
  const summary = "Record $" + amount.toFixed(2) + " deposited into " + bank + " on " + d.date +
    " (" + notes + ")? Cash on hand will fall from $" + balance.toFixed(2) + " to $" +
    moneySum([balance,-amount]).toFixed(2) + ". Revenue stays unchanged. No bank or Xero entries will be made.";
  return { summary, data: { amount, date, bankSourceKey, notes: bank + " / " + notes } };
}

export async function POST(req: NextRequest) {
  if (!verifyAlfredToken(req)) return alfredUnauthorized();
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) return alfredError(400,"invalid_json","Send a JSON object.");
  try {
    if ("confirmationToken" in body) {
      if (Object.keys(body).length !== 1) return alfredError(400,"invalid_confirmation","Send only confirmationToken.");
      return await prisma.$transaction(async tx => {
        const claim = await consumeProposal(resource,body.confirmationToken,tx);
        if (!claim.ok) return claim.response;
        const checked = await check(tx,claim.payload as Deposit);
        if (checked instanceof NextResponse) return checked;
        if (checked.summary !== claim.summary) return alfredError(409,"stale_balance","Cash on hand changed. Request a fresh proposal.");
        const record = await tx.cashDeposit.create({data:checked.data});
        return NextResponse.json({status:"confirmed",message:"Cash deposit recorded. Revenue unchanged.",recordId:record.id,record});
      },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});
    }
    if (!valid(body) || Object.keys(body).length !== 5) return alfredError(400,"invalid_deposit","Supply one posted CLW cash deposit since Dec 15, 2026 with its date, positive cents, bank, source and reference.");
    const checked = await check(prisma,body);
    if (checked instanceof NextResponse) return checked;
    const {summary} = checked;
    const {confirmationToken} = await createProposal(resource,body,summary);
    return NextResponse.json({status:"proposed",message:summary,summary,confirmationToken,expiresInSeconds:PROPOSAL_TTL_SECONDS});
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && ["P2002","P2034"].includes(e.code))
      return alfredError(409,"deposit_conflict","Check the cash ledger before retrying. Another deposit may already be recorded.");
    return alfredError(500,"deposit_error","Could not access the cash deposit ledger.");
  }
}
