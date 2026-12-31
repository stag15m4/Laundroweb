import { test } from "node:test";
import assert from "node:assert/strict";
import { billPoint, compareUsage, normalizeConsumption, utilitySeries, type AnalyticsBill } from "../src/lib/utility-analytics";

function bill(id: string, start: string, end: string, amount: number, overrides: Partial<AnalyticsBill> = {}): AnalyticsBill {
  return { id, type: "WATER", billingPeriodStart: start + "T00:00:00.000Z", billingPeriodEnd: end + "T00:00:00.000Z", usageAmount: amount, usageUnit: "gal", cost: 100, provider: "Water company", accountNumber: "one", ...overrides };
}
const today = "2026-12-31";
test("bill averages use calendar meter-read differences across DST and not the due month", () => {
  const p = billPoint(bill("a", "2026-10-15", "2026-11-15", 31000));
  assert.equal(p?.days, 31);
  assert.equal(p?.daily, 1000);
});
test("water conversions match and gas volume is not inferred to be energy", () => {
  assert.ok(Math.abs(normalizeConsumption("WATER", 1, "HCF")!.amount - 748.051948) < 0.00001);
  assert.equal(normalizeConsumption("GAS", 2, "MCF")?.amount, 20);
  assert.equal(normalizeConsumption("GAS", 2, "MCF")?.unit, "CCF");
  assert.equal(normalizeConsumption("GAS", 2, "Therms")?.unit, "therms");
  assert.equal(normalizeConsumption("ELECTRIC", 2, "kWh")?.unit, "kWh");
  assert.equal(normalizeConsumption("WATER", -1, "gal"), null);
});
test("weighted prior daily baseline handles differing bill durations and flags abnormal water", () => {
  const s = utilitySeries([
    bill("1", "2026-08-01", "2026-09-01", 31_000),
    bill("2", "2026-09-01", "2026-10-01", 30_000),
    bill("3", "2026-10-01", "2026-11-01", 31_000),
    bill("4", "2026-11-01", "2026-12-01", 45_000),
  ], null, today)[0];
  const c = compareUsage(s, today)!;
  assert.equal(c.baselineDaily, 1000);
  assert.equal(c.latest.daily, 1500);
  assert.equal(c.deltaPercent, 50);
  assert.equal(c.excessDaily, 500);
  assert.equal(c.suspectWater, true);
  assert.equal(c.stale, false);
});
test("overlapping and cross-account bills cannot establish a baseline", () => {
  const [s, other] = utilitySeries([
    bill("a", "2026-09-01", "2026-10-01", 30000),
    bill("b", "2026-09-20", "2026-10-20", 30000),
    bill("c", "2026-11-01", "2026-12-01", 30000),
    bill("d", "2026-11-01", "2026-12-01", 20000, { accountNumber: "two" }),
  ], null, today);
  assert.equal(s.excludedOverlaps, 2);
  assert.equal(compareUsage(s, today)?.baselineCount, 0);
  assert.equal(compareUsage(other, today)?.baselineCount, 0);
});
test("receipt intensity uses half-open service dates; unavailable or zero receipts stay null", () => {
  const b = bill("a", "2026-11-01", "2026-12-01", 30000);
  assert.equal(billPoint(b)?.per100, null);
  assert.equal(billPoint(b, [])?.per100, null);
  const p = billPoint(b, [{ date: "2026-11-01T12:00:00Z", amount: 1000 }, { date: "2026-12-01T12:00:00Z", amount: 9000 }]);
  assert.equal(p?.receipts, 1000);
  assert.equal(p?.per100, 3000);
});
test("moderate water increases are watched, not diagnosed; stale bills are labeled", () => {
  const s = utilitySeries([
    bill("a", "2026-08-01", "2026-09-01", 31000),
    bill("b", "2026-09-01", "2026-10-01", 34500),
  ], null, today)[0];
  const c = compareUsage(s, today)!;
  assert.equal(c.watchWater, true);
  assert.equal(c.suspectWater, false);
  assert.equal(c.stale, true);
  assert.equal(c.excessDaily, 150);
});
test("a single bill or noncomparable units cannot be treated as normal", () => {
  const s = utilitySeries([bill("a", "2026-11-01", "2026-12-01", 30000)], null, today)[0];
  assert.equal(compareUsage(s, today)?.baselineDaily, null);
  assert.equal(compareUsage(s, today)?.deltaPercent, null);
  const gas = utilitySeries([
    bill("g1", "2026-10-01", "2026-11-01", 600, { type: "GAS", usageUnit: "CCF" }),
    bill("g2", "2026-11-01", "2026-12-01", 800, { type: "GAS", usageUnit: "Therm" }),
  ], null, today);
  assert.equal(gas.length, 2);
  assert.ok(gas.every(s => compareUsage(s, today)?.baselineDaily === null));
});
