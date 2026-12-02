import { test } from "node:test";
import assert from "node:assert/strict";
import { allocateCardReceipts, summarizeCardAllocation, type AllocationEntry } from "../src/lib/card-allocation";
import { moneySum } from "../src/lib/money";

const row = (id: string, date: string, amount: number, machineType: string, source = "COIN"): AllocationEntry => ({ id, date, amount, machineType, source });

test("uses only attributed coin receipts in the 30 completed Eastern days before posting", () => {
  const entries = [
    row("old", "2026-10-31T03:59:59Z", 900, "DRYER"),
    row("w", "2026-10-31T04:00:00Z", 70, "WASHER"),
    { ...row("d", "2026-11-20T12:00Z", 30, "WASHER"), machine: { type: "DRYER" } },
    row("later", "2026-11-30T05:00Z", 900, "DRYER"),
    row("card", "2026-11-20T12:00Z", 900, "DRYER", "CARD"),
    row("fascard-daily-2026-11-20", "2026-11-20T12:00Z", 900, "DRYER"),
    row("unknown", "2026-11-20T12:00Z", 900, "OTHER"),
  ];
  const [r] = allocateCardReceipts(entries, [{ date: "2026-11-30T12:00Z", amount: 150 }]);
  assert.deepEqual([r.coinWasher, r.coinDryer, r.washer, r.dryer, r.unallocated], [70, 30, 105, 45, 0]);
});

test("per-deposit cents reconcile across report periods; missing mix stays unallocated", () => {
  const entries = [row("w", "2026-11-01T12:00Z", 1, "WASHER"), row("d", "2026-11-02T12:00Z", 1, "DRYER")];
  const receipts = [{ date: "2026-11-01T12:00Z", amount: 10 }, { date: "2026-11-03T12:00Z", amount: 0.01 }, { date: "2026-11-04T12:00Z", amount: 3.33 }];
  const allocated = allocateCardReceipts(entries, receipts);
  assert.equal(allocated[0].unallocated, 10);
  assert.equal(allocated[1].washer, 0.01);
  for (const r of allocated) assert.equal(moneySum([r.washer, r.dryer, r.unallocated]), r.amount);
  const total = summarizeCardAllocation(allocated);
  assert.equal(moneySum(Object.values(total)), 13.34);
  assert.deepEqual(allocateCardReceipts(entries, receipts.slice(2)), allocated.slice(2));
});

test("database range includes preceding-month coins and excludes pending deposits", { skip: !process.env.CARD_DEPOSIT_TEST_DATABASE_URL }, async () => {
  process.env.DATABASE_URL = process.env.CARD_DEPOSIT_TEST_DATABASE_URL;
  const { prisma } = await import("../src/lib/prisma");
  const { cardAllocationForRange } = await import("../src/lib/card-allocation-server");
  const { businessDayStart } = await import("../src/lib/business-calendar");
  const key = "allocation-" + Date.now();
  const date = businessDayStart("2042-11-02");
  try {
    await prisma.revenueEntry.createMany({ data: [
      { id: key + "-washer", date: businessDayStart("2042-10-22"), amount: 70, source: "COIN", machineType: "WASHER" },
      { id: key + "-dryer", date: businessDayStart("2042-10-23"), amount: 30, source: "COIN", machineType: "DRYER" },
    ] });
    await prisma.cardDeposit.createMany({ data: [
      { observedDate: date, postedDate: date, amount: 150, dedupeKey: key + "-posted" },
      { observedDate: date, amount: 54, dedupeKey: key + "-pending" },
    ] });
    assert.deepEqual(await cardAllocationForRange(businessDayStart("2042-11-01"), businessDayStart("2042-12-01")), { washer: 105, dryer: 45, unallocated: 0 });
  } finally {
    await prisma.cardDeposit.deleteMany({ where: { dedupeKey: { startsWith: key } } });
    await prisma.revenueEntry.deleteMany({ where: { id: { startsWith: key } } });
    await prisma.$disconnect();
  }
});
