// NC general state + local + transit rates, effective July 1, 2026.
// Source: https://www.ncdor.gov/taxes-forms/sales-and-use-tax/sales-and-use-tax-rates/current-sales-and-use-tax-rates
// This table applies to ordinary taxable laundry/linen services only.
import { WdfError } from "./wdf-pricing";
import type { ServiceLocation } from "./wdf-location";
export const SERVICE_TAX_KEY = "salesTax.serviceEffectiveDate";
export const RATE_TABLE_DATE = "2026-07-01";
const groups = [
  [675, "Alamance,Avery,Beaufort,Bladen,Brunswick,Burke,Caldwell,Camden,Carteret,Caswell,Chowan,Cleveland,Columbus,Craven,Currituck,Dare,Davie,Franklin,Gates,Granville,Guilford,Henderson,Hoke,Hyde,Iredell,Johnston,Lenoir,Macon,McDowell,Mitchell,Nash,Northampton,Pamlico,Pender,Perquimans,Person,Polk,Richmond,Scotland,Stokes,Transylvania,Tyrrell,Union,Vance,Warren,Watauga,Wayne,Wilson,Yadkin,Yancey"],
  [700, "Alexander,Alleghany,Anson,Ashe,Bertie,Buncombe,Cabarrus,Catawba,Chatham,Cherokee,Clay,Cumberland,Davidson,Duplin,Edgecombe,Forsyth,Gaston,Graham,Greene,Halifax,Harnett,Haywood,Hertford,Jackson,Jones,Lee,Lincoln,Madison,Martin,Montgomery,Moore,New Hanover,Onslow,Pasquotank,Pitt,Randolph,Robeson,Rockingham,Rowan,Rutherford,Sampson,Stanly,Surry,Swain,Washington,Wilkes"],
  [725, "Wake"], [750, "Durham,Orange"], [825, "Mecklenburg"],
] as const;
export const NC_COUNTY_RATES: ReadonlyMap<string, number> = new Map(groups.flatMap(([rate, names]) => names.split(",").map(name => [name.toLowerCase(), rate] as const)));
export function countyRateBps(location: Pick<ServiceLocation, "county" | "state"> | null | undefined) {
  if (location?.state !== "NC" || typeof location.county !== "string") throw new WdfError("Confirm the North Carolina service location before calculating tax.");
  const rate = NC_COUNTY_RATES.get(location.county.trim().replace(/ County$/i, "").toLowerCase());
  if (!rate) throw new WdfError("Unknown service county; confirm the address before invoicing.");
  return rate;
}
export function serviceTaxQuote(subtotalCents: number, location: Pick<ServiceLocation, "county" | "state"> | null | undefined, active: boolean) {
  const taxRateBps = active ? countyRateBps(location) : null;
  const salesTaxCents = Math.round(subtotalCents * (taxRateBps ?? 0) / 10000);
  return { subtotalCents, taxRateBps, salesTaxCents, totalCents: subtotalCents + salesTaxCents };
}
export function verifyTaxPreview(quote: ReturnType<typeof serviceTaxQuote>, expected: unknown) {
  if (quote.taxRateBps === null && expected == null) return;
  if (expected !== quote.salesTaxCents) throw new WdfError("Sales tax or price changed. Reload the invoice preview before saving.", 409);
}
export function activeServiceTax(effectiveDate: string | null, day: string) {
  return effectiveDate !== null && effectiveDate >= RATE_TABLE_DATE && day >= effectiveDate;
}
// Allocate cash-basis collected tax proportionally to total payment balance.
// Cumulative rounding ensures fully paid invoices allocate exactly the invoice tax.
export function paymentTaxDelta(total: number, tax: number, paid: number, signedPayment: number) {
  if (!tax) return 0;
  if (!Number.isSafeInteger(total) || total <= 0 || paid < 0 || paid > total || paid + signedPayment < 0 || paid + signedPayment > total) throw new WdfError("Invalid payment tax allocation.");
  const allocated = (amount: number) => Math.round(amount * tax / total);
  return allocated(paid + signedPayment) - allocated(paid);
}
// Void only if the remaining recorded tax still agrees with the remaining
// paid balance. Otherwise reverse subsequent entries first.
export function canVoidServicePayment(total: number, tax: number, paid: number, collectedTax: number, amount: number, paymentTax: number) {
  if (!tax) return true;
  return collectedTax - paymentTax === Math.round((paid - amount) * tax / total);
}
