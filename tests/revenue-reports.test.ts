import { test } from "node:test";
import assert from "node:assert/strict";
import { computeMetrics, postedCardReceipts, reportRevenue, sumInRange, utilityBillsInRange } from "../src/lib/revenue-reports";
import { utilityReportingRangeWhere } from "../src/lib/invoice-dates";
import { businessMonthRange } from "../src/lib/business-calendar";
import { getChartBuckets, getPeriodRange } from "../src/lib/report-periods";

test("posted settlements flow into report totals and charts once, with pending and machine reports excluded", () => {
  const date = "2026-11-25T12:00:00Z";
  const revenue = reportRevenue([
    { id: "coin", date, amount: "100.00", source: "COIN", collectionId: "pull" },
    { id: "vending", date, amount: "10.00", source: "VENDING", collectionId: "pull" },
    { id: "fascard-period-2026-11-01_2026-11-30", date, amount: "999", source: "CARD", collectionId: null },
  ]);
  const cards = postedCardReceipts([
    { postedDate: date, amount: 14.25 },
    { postedDate: "2026-10-25T12:00:00Z", amount: 5 },
    { postedDate: null, amount: 54 },
  ]);
  const anchor = new Date(2026, 10, 25);
  for (const type of ["day", "week", "month", "year"] as const) {
    const range = getPeriodRange(type, anchor);
    const result = computeMetrics(range, revenue, [{ date, amount: "20", category: "OTHER" }], [], [{ date, amount: "612" }], cards);
    const expectedCard = type === "year" ? 19.25 : 14.25;
    assert.equal(result.cardRevenue, expectedCard);
    assert.equal(result.grossRevenue, 110 + expectedCard);
    assert.equal(result.netProfit, 90 + expectedCard);
    assert.equal(result.coinRevenue, 100);
    assert.equal(result.vendingRevenue, 10);
    assert.equal(result.collections, 1);
    assert.equal(result.deposits, 612);
    const buckets = getChartBuckets(type, anchor);
    if (buckets.length) assert.equal(buckets.reduce((sum, b) => sum + sumInRange(revenue, b.range) + sumInRange(cards, b.range), 0), result.grossRevenue);
  }
  assert.equal(computeMetrics(getPeriodRange("month", new Date(2026, 9, 1)), revenue, [], [], [], cards).cardRevenue, 5);
});

test("services, refunds, and other revenue reconcile without adding payment counts to collections", () => {
  const date = "2026-11-25T12:00:00Z";
  const rows = ["WDF", "LINEN", "WDF", "OTHER"].map((source, i) => ({
    id: "service-" + i, date, amount: ["30", "35", "-5", "10"][i], source, collectionId: null,
  }));
  const result = computeMetrics(getPeriodRange("month", new Date(2026, 10, 25)), rows, [], [], [], []);
  assert.equal(result.serviceRevenue, 60);
  assert.equal(result.otherRevenue, 10);
  assert.equal(result.grossRevenue, result.coinRevenue + result.cardRevenue + result.vendingRevenue + result.serviceRevenue + result.otherRevenue);
  assert.equal(result.collections, 1);
});

test("utilities count in the due month, including upcoming bills, and reduce profit exactly once", () => {
  const bills = [
    { type: "GAS", billingPeriodEnd: "2026-11-25T00:00:00.000Z", dueDate: "2026-12-16T00:00:00.000Z", cost: "215.93", usageAmount: "143" },
    { type: "ELECTRIC", billingPeriodEnd: "2026-11-24T00:00:00.000Z", dueDate: "2026-12-29T00:00:00.000Z", cost: "231.71", usageAmount: "1212.4" },
    { type: "SEWER", billingPeriodEnd: "2026-11-10T00:00:00.000Z", dueDate: "2026-12-12T00:00:00.000Z", cost: "46.00", usageAmount: "1080" },
  ];
  const date = "2026-12-27T12:00:00Z";
  const revenue = [{ id: "coin", date, amount: "3135.00", source: "COIN", collectionId: "pull" }];
  const expenses = [{ date, amount: "2104.99", category: "OTHER" }];
  const december = getPeriodRange("month", new Date(2026, 11, 27));
  const result = computeMetrics(december, revenue, expenses, bills, [], []);
  assert.equal(result.utilities, 493.64);
  assert.equal(result.expenses, 2104.99);
  assert.equal(result.netProfit, 536.37);
  assert.deepEqual(utilityBillsInRange(bills, december), bills);
  assert.equal(computeMetrics(getPeriodRange("month", new Date(2026, 10, 27)), [], [], bills, [], []).utilities, 0);
  assert.equal(computeMetrics(getPeriodRange("day", new Date(2026, 11, 29)), [], [], bills, [], []).utilities, 231.71);
});

test("utility reporting preserves missing due dates and respects calendar boundaries", () => {
  const base = { type: "GAS", cost: "10", usageAmount: "1", billingPeriodEnd: "2026-12-01T00:00:00.000Z" };
  const bills = [
    { ...base, dueDate: null },
    { ...base, dueDate: "2026-12-01T00:00:00.000Z" },
    { ...base, dueDate: "2027-01-01T00:00:00.000Z" },
  ];
  const december = getPeriodRange("month", new Date(2026, 11, 27));
  assert.deepEqual(utilityBillsInRange(bills, december), bills.slice(0, 2));
  const january = getPeriodRange("month", new Date(2027, 0, 1));
  assert.deepEqual(utilityBillsInRange(bills, january), [bills[2]]);
  const { gte: start, lt: end } = businessMonthRange(new Date("2026-12-15T12:00:00Z"));
  const first = new Date("2026-12-01T00:00:00Z");
  const last = new Date("2027-01-01T00:00:00Z");
  assert.deepEqual(utilityReportingRangeWhere(start, end), {
    OR: [
      { OR: [{ dueDate: { gte: start, lt: end, not: last } }, { dueDate: first }] },
      { AND: [{ dueDate: null }, { OR: [{ billingPeriodEnd: { gte: start, lt: end, not: last } }, { billingPeriodEnd: first }] }] },
    ],
  });
});
