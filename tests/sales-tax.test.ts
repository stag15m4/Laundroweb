import assert from "node:assert/strict";
import { test } from "node:test";
import { cents, e500, filingPeriod, vendingBasis } from "../src/lib/sales-tax";

test("calendar filing ranges include the selected month and handle year rollover", () => {
  assert.deepEqual(filingPeriod("2026-12", "quarter"), { start: "2026-10-01", end: "2027-01-01" });
  assert.deepEqual(filingPeriod("2026-11", "month"), { start: "2026-11-01", end: "2026-12-01" });
  assert.throws(() => filingPeriod("2026-13", "month"));
});
test("coin vending half exemption and tax-inclusive backout", () => {
  assert.deepEqual(vendingBasis(21400, 10700, true), { exempt: 10700, taxable: 20000, embeddedTax: 1400 });
  assert.deepEqual(vendingBasis(10000, 0, false), { exempt: 5000, taxable: 5000, embeddedTax: 0 });
});
test("E-500 separates taxable from exempt and does not double count county bases", () => {
  const d = e500(100000, [{ county: "Sampson County", rate: "2.25", receipts: 20000, use: 10000 }, { county: "Wake County", rate: "2+0.5", receipts: 40000, use: 0 }], 1000, 50);
  assert.equal(d.gross, 161000);
  assert.deepEqual(d.lines.map(l => [l.line, l.receipts, l.use, l.tax]), [[4,60000,10000,3325],[8,40000,0,800],[9,20000,10000,675],[10,40000,0,200],[12,0,0,0]]);
  assert.equal(d.total, 5050);
  assert.equal(d.e536, true);
});
test("zero tax with exempt machine receipts, and invalid values", () => {
  const d = e500(10000, []);
  assert.equal(d.gross, 10000); assert.equal(d.total, 0); assert.equal(d.e536, false);
  assert.equal(cents("12.34"),1234); assert.equal(cents("-1"),null); assert.equal(cents(""),null);
});
