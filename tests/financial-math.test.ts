import { test } from "node:test";
import assert from "node:assert/strict";
import { moneySum } from "../src/lib/money";
import { businessDayStart, businessMonthRange } from "../src/lib/business-calendar";
import { stepForward } from "../src/lib/recurring-frequency";
import { getPeriodRange, inRange } from "../src/lib/report-periods";
import { monthRange } from "../src/lib/turns";
import { alfredDateRange } from "../src/lib/alfred-dates";

test("cent sums and regrouped amounts agree exactly", () => {
  assert.equal(moneySum(Array(1000).fill("0.01")), 10);
  assert.equal(moneySum([0.1, 0.2, -0.3]), 0);
  assert.throws(() => moneySum([NaN]));
});
test("Eastern reporting includes late evening and spans daylight saving correctly", () => {
  const nov = getPeriodRange("month", new Date(2026, 10, 1, 12));
  assert.equal(inRange("2026-12-01T04:59:59Z", nov), true);
  assert.equal(inRange("2026-12-01T05:00:00Z", nov), false);
  const spring = alfredDateRange("2026-03-08", "2026-03-08")!;
  assert.equal(spring.lt!.getTime() - spring.gte!.getTime(), 23 * 3600000);
  assert.equal(businessMonthRange(new Date("2026-12-01T01:43Z")).gte.toISOString(), "2026-11-01T04:00:00.000Z");
});
test("operating days exclude dates before opening and include today at midnight", () => {
  const r = monthRange("2026-11", businessDayStart("2026-11-15"), new Date("2026-11-20T05:00Z"));
  assert.equal(r.days, 6);
  assert.equal(r.daysInMonth, 16);
  assert.equal(r.start.toISOString(), "2026-11-15T05:00:00.000Z");
  assert.equal(monthRange("2026-11", null, new Date("2026-12-01T01:00Z")).days, 30);
});
test("recurring month end and leap dates keep the original schedule", () => {
  const jan = new Date("2027-01-31T12:00Z");
  const feb = stepForward(jan, "MONTHLY", jan);
  assert.equal(feb.toISOString(), "2027-02-28T12:00:00.000Z");
  assert.equal(stepForward(feb, "MONTHLY", jan).toISOString(), "2027-03-31T12:00:00.000Z");
  const leap = new Date("2024-02-29T12:00Z");
  let next = leap;
  for (let i = 0; i < 4; i++) next = stepForward(next, "YEARLY", leap);
  assert.equal(next.toISOString(), "2028-02-29T12:00:00.000Z");
});
