import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { serviceReceipts } from "@/lib/service-receipts";
export async function GET() {
  if (!await getServerSession(authOptions)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return NextResponse.json(await serviceReceipts());
}
