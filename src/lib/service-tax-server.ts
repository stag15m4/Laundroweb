import type { Prisma } from "@prisma/client";
import { businessDay } from "./business-calendar";
import { SERVICE_TAX_KEY, activeServiceTax } from "./service-tax";
type Db = Pick<Prisma.TransactionClient, "setting">;
export async function serviceTaxConfig(db: Db) {
  const config = await db.setting.findUnique({ where: { key: SERVICE_TAX_KEY } });
  const effectiveDate = config?.value || null;
  const today = businessDay();
  return { effectiveDate, today, active: activeServiceTax(effectiveDate, today) };
}
