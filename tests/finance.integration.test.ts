import { test } from "node:test";
import assert from "node:assert/strict";

test("linked repair expenses and service receipts remain consistent through updates and refunds", { skip: !process.env.CARD_DEPOSIT_TEST_DATABASE_URL }, async () => {
  process.env.DATABASE_URL = process.env.CARD_DEPOSIT_TEST_DATABASE_URL;
  const { prisma } = await import("../src/lib/prisma");
  const { syncMaintenanceExpense } = await import("../src/lib/maintenance-expense");
  const { serviceReceipts } = await import("../src/lib/service-receipts");
  const ref = "finance-" + Date.now();
  const customer = await prisma.wdfCustomer.create({ data: { name: ref } });
  const log = await prisma.maintenanceLog.create({ data: { date: new Date("2026-11-25T12:00Z"), description: ref, type: "Repair", cost: 125.50 } });
  let orderId: string | undefined;
  try {
    await prisma.$transaction(tx => syncMaintenanceExpense(tx, log));
    await prisma.$transaction(tx => syncMaintenanceExpense(tx, log));
    assert.equal(await prisma.expense.count({ where: { id: "maintenance-" + log.id } }), 1);
    assert.equal(Number((await prisma.expense.findUniqueOrThrow({ where: { id: "maintenance-" + log.id } })).amount), 125.50);
    await prisma.$transaction(tx => syncMaintenanceExpense(tx, { ...log, cost: 75 }));
    assert.equal(Number((await prisma.expense.findUniqueOrThrow({ where: { id: "maintenance-" + log.id } })).amount), 75);
    await prisma.$transaction(tx => syncMaintenanceExpense(tx, { ...log, cost: 0 }));
    assert.equal(await prisma.expense.count({ where: { id: "maintenance-" + log.id } }), 0);
    const order = await prisma.wdfOrder.create({ data: {
      requestKey: ref, requestDigest: ref, customerId: customer.id, customerName: ref,
      weightHundredths: 1000, rateCents: 200, minimumCents: 2500, pricingSource: "STANDARD",
      laundryCents: 2500, totalCents: 2500, createdById: ref, createdByName: ref,
    } });
    orderId = order.id;
    const payment = { orderId, requestDigest: ref, recordedById: ref, recordedByName: ref, method: "CASH" };
    const first = await prisma.wdfPayment.create({ data: { ...payment, requestKey: ref + "-paid", amountCents: 2500 } });
    await prisma.wdfPayment.create({ data: { ...payment, requestKey: ref + "-refund", amountCents: -500, kind: "REFUND" } });
    await prisma.wdfPayment.create({ data: { ...payment, requestKey: ref + "-void", amountCents: 9999, voidedAt: new Date() } });
    // A cancellation must not erase prior receipts/refunds from period history.
    await prisma.wdfOrder.update({ where: { id: orderId }, data: { status: "CANCELLED" } });
    const rows = (await serviceReceipts()).filter(p => p.collectedBy === ref);
    assert.equal(rows.length, 2);
    assert.equal(rows.reduce((s, r) => s + Number(r.amount), 0), 20);
    const { invoiceRangeWhere } = await import("../src/lib/invoice-dates");
    const { businessDayStart } = await import("../src/lib/business-calendar");
    await prisma.expense.createMany({ data: [
      { id: ref + "-nov", date: new Date("2040-11-01T00:00Z"), category: ref, description: ref, amount: 10 },
      { id: ref + "-dec", date: new Date("2040-12-01T00:00Z"), category: ref, description: ref, amount: 20 },
      { id: ref + "-late", date: new Date("2040-12-01T04:00Z"), category: ref, description: ref, amount: 30 },
    ] });
    const november = await prisma.expense.aggregate({ where: { category: ref, ...invoiceRangeWhere("date", businessDayStart("2040-11-01"), businessDayStart("2040-12-01")) }, _sum: { amount: true } });
    assert.equal(Number(november._sum.amount), 40);
    assert.equal(rows.find(r => r.id === "service-" + first.id)?.date, first.createdAt.toISOString());
  } finally {
    if (orderId) {
      await prisma.wdfPayment.deleteMany({ where: { orderId } });
      await prisma.wdfOrder.delete({ where: { id: orderId } });
    }
    await prisma.expense.deleteMany({ where: { category: ref } });
    await prisma.wdfCustomer.delete({ where: { id: customer.id } });
    await prisma.expense.deleteMany({ where: { id: "maintenance-" + log.id } });
    await prisma.maintenanceLog.delete({ where: { id: log.id } });
    await prisma.$disconnect();
  }
});
