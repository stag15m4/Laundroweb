import type { Prisma } from "@prisma/client";
import { moneySum } from "@/lib/money";

export async function cashBalance(tx: Prisma.TransactionClient) {
  const [vending, changer, deposits, services] = await Promise.all([
    tx.revenueEntry.aggregate({ where: { source: "VENDING" }, _sum: { amount: true } }),
    tx.coinChangerLog.aggregate({ _sum: { amount: true } }),
    tx.cashDeposit.aggregate({ _sum: { amount: true } }),
    tx.wdfPayment.aggregate({ where: { method: "CASH", voidedAt: null }, _sum: { amountCents: true } }),
  ]);
  return moneySum([(services._sum.amountCents ?? 0) / 100, Number(vending._sum.amount ?? 0), Number(changer._sum.amount ?? 0), -Number(deposits._sum.amount ?? 0)]);
}
