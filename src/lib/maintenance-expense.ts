import type { Prisma } from "@prisma/client";

// Deterministic IDs give each maintenance record exactly one expense.
// Both sides are updated within the caller's transaction.
export async function syncMaintenanceExpense(tx: Prisma.TransactionClient, log: {
  id: string; date: Date; description: string; cost: Prisma.Decimal | number | null;
  vendor: string | null; status: string;
}) {
  const id = "maintenance-" + log.id;
  if (log.status !== "COMPLETED" || !log.cost || Number(log.cost) <= 0) {
    await tx.expense.deleteMany({ where: { id } });
    return;
  }
  const data = { date: log.date, category: "Repairs", description: log.description, amount: log.cost,
    vendor: log.vendor, notes: "Linked maintenance record " + log.id };
  await tx.expense.upsert({ where: { id }, create: { id, ...data }, update: data });
}
