import { prisma } from "./prisma";
import type { Prisma } from "@prisma/client";

export async function serviceReceipts(range?: Prisma.DateTimeFilter) {
  const payments = await prisma.wdfPayment.findMany({
    where: { voidedAt: null, ...(range ? { createdAt: range } : {}) },
    include: { order: { select: { number: true, fulfillment: true } } },
    orderBy: { createdAt: "desc" },
  });
  return payments.map(p => ({
    id: "service-" + p.id, date: p.createdAt.toISOString(), amount: (p.amountCents / 100).toFixed(2),
    source: p.order.fulfillment === "LINEN" ? "LINEN" : "WDF", paymentMethod: p.method,
    notes: p.kind + " for invoice #" + p.order.number + (p.reference ? " · " + p.reference : ""),
    collectedBy: p.recordedByName, machine: null, machineId: null, machineType: null, collectionId: null,
  }));
}
