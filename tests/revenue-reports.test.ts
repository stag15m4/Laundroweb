import { test } from "node:test";
import assert from "node:assert/strict";
import { computeMetrics, postedCardReceipts, reportRevenue, sumInRange } from "../src/lib/revenue-reports";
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
