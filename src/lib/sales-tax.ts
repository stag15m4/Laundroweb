// E-500 worksheet for ordinary NC retail sales (July 2026 form onward).
// Tax bases are integer cents and exclude collected sales tax.
export type CountyRate = "2" | "2.25" | "2+0.5" | "2.25+0.5" | "2+0.5+1";
export const COUNTY_RATES: Record<CountyRate, readonly [number, number, number]> = {
  "2": [200, 0, 0], "2.25": [225, 0, 0], "2+0.5": [200, 50, 0],
  "2.25+0.5": [225, 50, 0], "2+0.5+1": [200, 50, 100],
};
export type CountyBase = { county: string; rate: CountyRate; receipts: number; use: number };
export function cents(value: string): number | null {
  if (!/^\d{1,8}(\.\d{1,2})?$/.test(value)) return null;
  return Math.round(Number(value) * 100);
}
export function vendingBasis(half: number, full: number, inclusive: boolean) {
  // NCDOR SUTB 83-2(C): halve qualifying gross, then back tax out of
  // the resulting taxable amount when the displayed vend price includes tax.
  const exempt = Math.round(half / 2);
  const grossTaxable = half - exempt + full;
  const taxable = inclusive ? Math.round(grossTaxable * 10000 / 10700) : grossTaxable;
  return { exempt, taxable, embeddedTax: grossTaxable - taxable };
}
export function e500(exempt: number, counties: CountyBase[], resale = 0, excess = 0) {
  const lines = [
    { line: 4, label: "State general rate", bp: 475 },
    { line: 8, label: "County 2%", bp: 200 },
    { line: 9, label: "County 2.25%", bp: 225 },
    { line: 10, label: "Transit 0.5%", bp: 50 },
    { line: 12, label: "Additional county 1%", bp: 100 },
  ].map(line => ({ ...line, receipts: 0, use: 0, tax: 0 }));
  for (const county of counties) {
    const [local, transit, additional] = COUNTY_RATES[county.rate];
    for (const line of lines) {
      if (line.line === 4 || line.line === (local === 200 ? 8 : 9) ||
        (line.line === 10 && transit) || (line.line === 12 && additional)) {
        line.receipts += county.receipts;
        line.use += county.use;
      }
    }
  }
  for (const line of lines) line.tax = Math.round((line.receipts + line.use) * line.bp / 10000);
  const gross = exempt + resale + lines[0].receipts;
  const tax = lines.reduce((sum, l) => sum + l.tax, 0);
  return { gross, exempt, resale, lines, tax, excess, total: tax + excess,
    e536: counties.some(c => c.county !== "Sampson County" && (c.receipts || c.use)) };
}
export function filingPeriod(anchor: string, frequency: "month" | "quarter") {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(anchor)) throw new Error("Invalid filing month.");
  const [year, month] = anchor.split("-").map(Number);
  const startMonth = frequency === "quarter" ? Math.floor((month - 1) / 3) * 3 : month - 1;
  const start = new Date(Date.UTC(year, startMonth, 1)).toISOString().slice(0, 10);
  const end = new Date(Date.UTC(year, startMonth + (frequency === "quarter" ? 3 : 1), 1)).toISOString().slice(0, 10);
  return { start, end };
}
export type TaxSources = {
  start: string; end: string; coin: number; cardReports: number; cardDeposits: number;
  pendingCard: number; vending: number; other: number; partialReports: string[];
  services: { county: string; amount: number; wdf: number; linen: number; tax: number; legacyGross: number }[];
  entries: { id: string; date: string; kind: string; amount: number; note: string; gross?: number; salesTax?: number; taxRateBps?: number | null }[];
};
