import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { assertWdfOrigin, respond, wdfActor } from "@/lib/wdf-server";
import { serviceTaxConfig } from "@/lib/service-tax-server";
import { SERVICE_TAX_KEY } from "@/lib/service-tax";
import { isBusinessDate } from "@/lib/fascardReportPeriods";
import { WdfError } from "@/lib/wdf-pricing";

export async function GET() {
  return respond(async () => { await wdfActor(); return serviceTaxConfig(prisma); });
}
export async function POST(req: NextRequest) {
  return respond(async () => {
    const actor = await wdfActor();
    if (actor.role !== "OWNER") throw new WdfError("Owner access required.", 403);
    assertWdfOrigin(req);
    const body = await req.json().catch(() => null);
    if (!body || !isBusinessDate(body.effectiveDate) || body.confirmed !== true) throw new WdfError("Choose an effective date and confirm registration, rates and contract review.");
    return prisma.$transaction(async tx => {
      const current = await serviceTaxConfig(tx);
      if (current.active) throw new WdfError("Tax collection is already active. An active start date cannot be changed here.", 409);
      if (body.effectiveDate < current.today) throw new WdfError("Choose today or a future date. Historical invoices will not be changed.");
      if (body.expectedDate !== current.effectiveDate) throw new WdfError("Tax configuration changed. Refresh before saving.", 409);
      await tx.setting.upsert({ where: { key: SERVICE_TAX_KEY }, create: { key: SERVICE_TAX_KEY, value: body.effectiveDate }, update: { value: body.effectiveDate } });
      return serviceTaxConfig(tx);
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  });
}
