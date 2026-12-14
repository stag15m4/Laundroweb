import { test } from "node:test";
import assert from "node:assert/strict";
import { serviceTaxQuote, countyRateBps, NC_COUNTY_RATES, activeServiceTax, paymentTaxDelta, canVoidServicePayment, verifyTaxPreview } from "../src/lib/service-tax";
test("verified NC general rates cover all 100 counties; unknown counties fail closed", () => {
  assert.equal(NC_COUNTY_RATES.size,100);
  for (const [county, rate] of [["Sampson County",700],["Harnett County",700],["Johnston County",675],["Wake County",725],["Durham County",750],["Mecklenburg County",825]] as const) assert.equal(countyRateBps({county,state:"NC"}),rate);
  assert.throws(() => countyRateBps({county:"Unknown County",state:"NC"}));
  assert.throws(() => countyRateBps({county:"Sampson County",state:"SC"}));
});
test("tax is added, never absorbed; inactive historical pricing is unchanged", () => {
  const location = { county:"Sampson County",state:"NC" };
  assert.deepEqual(serviceTaxQuote(4000,location,true), {subtotalCents:4000,taxRateBps:700,salesTaxCents:280,totalCents:4280});
  assert.equal(serviceTaxQuote(3500,location,true).totalCents,3745);
  assert.equal(serviceTaxQuote(3500,null,false).totalCents,3500);
  assert.equal(activeServiceTax(null,"2026-12-14"),false);
  assert.equal(activeServiceTax("2026-12-15","2026-12-14"),false);
  assert.equal(activeServiceTax("2026-12-15","2026-12-15"),true);
  assert.throws(() => verifyTaxPreview(serviceTaxQuote(4000,location,true),0));
});
test("partial payments and refunds reconcile exactly on full collection", () => {
  const total=4280,tax=280;
  let paid=0, collected=0;
  for (const amount of [1000,1,2000,-333,1612]) {
    collected += paymentTaxDelta(total,tax,paid,amount); paid += amount;
    assert.equal(collected,Math.round(paid*tax/total));
  }
  assert.equal(paid,total); assert.equal(collected,tax);
  assert.equal(paymentTaxDelta(total,tax,total,-total),-tax);
  assert.equal(paymentTaxDelta(total,0,1000,-500),0);
});
test("void cannot silently misallocate a later payment's rounding cent", () => {
  assert.equal(canVoidServicePayment(107,7,107,7,107,7),true);
  assert.equal(canVoidServicePayment(107,7,9,1,1,0),true);
  assert.equal(canVoidServicePayment(107,7,8,1,1,0),false);
});
