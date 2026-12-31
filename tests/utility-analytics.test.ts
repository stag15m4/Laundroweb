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

import { evaluateUtility, type UtilityReview } from "../src/lib/utility-investigations";
import { matchedSewerCost } from "../src/lib/utility-analytics";
const monthly = (values: number[], overrides: Partial<AnalyticsBill> = {}) => values.map((daily, i) => {
  const start = new Date(Date.UTC(2026, 4 + i, 1)).toISOString().slice(0, 10);
  const end = new Date(Date.UTC(2026, 5 + i, 1)).toISOString().slice(0, 10);
  const days = (Date.parse(end) - Date.parse(start)) / 86400000;
  return bill("m" + i, start, end, daily * days, overrides);
});
const evaluate = (bills: AnalyticsBill[], reviews: UtilityReview[] = [], day = "2026-12-01") =>
  evaluateUtility(utilitySeries(bills, null, day)[0], reviews, day);
function review(bills: AnalyticsBill[], index: number, decision: string): UtilityReview {
  const p = billPoint(bills[index])!;
  return { id: "r" + index, billId: p.id, version: p.version, decision, note: null, createdAt: "2026-12-01T15:00:00Z" };
}
test("startup outlier and one subsequent bill do not create a false investigation", () => {
  const e = evaluate(monthly([0.32, 40]), [], "2026-07-02");
  assert.equal(e.current, null);
  assert.equal(e.findings.length, 0);
  assert.equal(e.baselineReady, false);
  assert.equal(evaluate(monthly([0.32, 40, 41]), [], "2026-08-02").baselineReady, true);
});
test("persistent increases stay one open episode and cannot contaminate baseline", () => {
  const b = monthly([100, 101, 160, 175, 170], { type: "GAS", usageUnit: "Therm" });
  const e = evaluate(b, [], "2026-10-03");
  assert.equal(e.findings.length, 1);
  assert.equal(e.current?.first.id, "m2");
  assert.equal(e.current?.latest.id, "m4");
  assert.ok(e.current!.baselineDaily < 102);
});
test("subsequent normal complete bill automatically closes and archives exception", () => {
  const e = evaluate(monthly([100, 100, 160, 170, 102]), [], "2026-10-02");
  assert.equal(e.current, null);
  assert.equal(e.findings[0].status, "normalized");
  assert.equal(e.findings[0].closedBy?.id, "m4");
});
test("a stale unresolved finding is not current and not falsely resolved", () => {
  const e = evaluate(monthly([100, 100, 160]), [], "2026-10-01");
  assert.equal(e.current, null);
  assert.equal(e.needsBill, true);
  assert.equal(e.findings[0].status, "open");
});
test("owner accepts changed operations, new baseline persists, reopening and bill edits invalidate decision", () => {
  const b = monthly([100, 100, 160, 162]);
  const r = review(b, 2, "NORMAL");
  const e = evaluate(b, [r], "2026-09-02");
  assert.equal(e.findings[0].status, "reviewed");
  assert.equal(e.current, null);
  assert.equal(e.comparison?.baselineDaily, 160);
  const reopened = { ...r, decision: "REOPEN", id: "later", createdAt: "2026-12-02T15:00:00Z" };
  assert.equal(evaluate(b, [r, reopened], "2026-09-02").current?.latest.id, "m3");
  const corrected = b.map((x, i) => i === 2 ? { ...x, usageAmount: Number(x.usageAmount) + 100 } : x);
  assert.equal(evaluate(corrected, [r], "2026-09-02").current?.latest.id, "m3");
});
test("repair or exclusion closes episode without accepting high usage as normal", () => {
  const b = monthly([100, 100, 150, 155]);
  for (const decision of ["REPAIRED", "EXCLUDE"]) {
    const e = evaluate(b, [review(b, 2, decision)], "2026-09-02");
    assert.equal(e.findings[0].status, "reviewed");
    assert.equal(e.current?.first.id, "m3");
    assert.equal(e.current?.baselineDaily, 100);
  }
});
test("partial periods cannot close an investigation or train a baseline", () => {
  const b = [...monthly([100, 100, 150]), bill("partial", "2026-08-01", "2026-08-05", 400)];
  const e = evaluate(b, [], "2026-08-08");
  assert.equal(e.current, null);
  assert.equal(e.needsBill, true);
  assert.equal(e.findings[0].status, "open");
});
test("Clinton provider alias only reconciles matching nonempty accounts; sewer is matched cost, not consumption", () => {
  const b = monthly([100, 101], { provider: "City of Clinton" });
  b[0].provider = "Town of Clinton";
  const sewer = { ...b[1], id: "sewer", type: "SEWER", cost: 46 };
  assert.equal(utilitySeries([...b, sewer], null, today).filter(s => s.type === "WATER").length, 1);
  assert.equal(matchedSewerCost([...b, sewer], b[1].id), 46);
  assert.equal(matchedSewerCost([...b, { ...sewer, accountNumber: "different" }], b[1].id), null);
  assert.equal(utilitySeries(b.map(x => ({ ...x, accountNumber: null })), null, today).length, 2);
});
