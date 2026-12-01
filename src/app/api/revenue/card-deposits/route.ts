import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { Prisma } from "@prisma/client";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { DepositError, listDeposits, parseDeposits, writeDeposits } from "@/lib/card-deposits";

function failure(error: unknown) {
  if (error instanceof DepositError) return NextResponse.json({ error: error.message, candidates: error.candidates }, { status: error.status });
  if (error instanceof Prisma.PrismaClientKnownRequestError && ["P2002", "P2034"].includes(error.code)) return NextResponse.json({ error: "Ledger changed. Reload before retrying." }, { status: 409 });
  return NextResponse.json({ error: "Could not access card deposits." }, { status: 500 });
}
export async function GET(req: NextRequest) {
  if (!await getServerSession(authOptions)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try { return NextResponse.json(await listDeposits(prisma, req.nextUrl.searchParams.get("from"), req.nextUrl.searchParams.get("to"))); }
  catch (error) { return failure(error); }
}
export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session || (session.user as { role?: string }).role !== "OWNER") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  try {
    const deposits = parseDeposits(await req.json().catch(() => null));
    const records = await prisma.$transaction(tx => writeDeposits(tx, deposits), { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return NextResponse.json(records, { status: 201 });
  } catch (error) { return failure(error); }
}
