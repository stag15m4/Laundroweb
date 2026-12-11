import { NextRequest, NextResponse } from "next/server";
import { verifyAlfredToken, alfredUnauthorized } from "@/lib/alfred-auth";
import { alfredError } from "@/lib/alfred-write";
import { alfredDateRange } from "@/lib/alfred-dates";
import { cashIntegrity } from "@/lib/cash-integrity";
import { isBusinessDate } from "@/lib/fascardReportPeriods";

export async function GET(req: NextRequest) {
  if (!verifyAlfredToken(req)) return alfredUnauthorized();
  const range = alfredDateRange(req.nextUrl.searchParams.get("from"), req.nextUrl.searchParams.get("to"));
  if (range === null) return alfredError(400, "invalid_date", "Choose valid dates (YYYY-MM-DD).");
  const baselineThrough = req.nextUrl.searchParams.get("baselineThrough");
  if (baselineThrough && !isBusinessDate(baselineThrough)) return alfredError(400,"invalid_baseline","Choose a valid baseline end date.");
  try {
    return NextResponse.json(await cashIntegrity(range,baselineThrough));
  } catch {
    return alfredError(500,"collection_read_failed","Could not read quarter and changer cash collections.");
  }
}
