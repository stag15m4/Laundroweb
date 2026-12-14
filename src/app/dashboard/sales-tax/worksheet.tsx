"use client";

import { Activation } from "./activation";
import { useState } from "react";
import { Header } from "@/components/layout/Header";
import { PageTabs } from "@/components/layout/PageTabs";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { businessDay } from "@/lib/business-calendar";
import { cents, COUNTY_RATES, e500, vendingBasis, type CountyRate, type TaxSources } from "@/lib/sales-tax";

const dollars = (n: number) => (n / 100).toFixed(2);
const money = (n: number) => "$" + dollars(n);
const local225 = "Alexander,Alleghany,Anson,Ashe,Bertie,Buncombe,Cabarrus,Catawba,Chatham,Cherokee,Clay,Cumberland,Davidson,Duplin,Edgecombe,Forsyth,Gaston,Graham,Greene,Halifax,Harnett,Haywood,Hertford,Jackson,Jones,Lee,Lincoln,Madison,Martin,Montgomery,Moore,New Hanover,Onslow,Pasquotank,Pitt,Randolph,Robeson,Rockingham,Rowan,Rutherford,Sampson,Stanly,Surry,Swain,Washington,Wilkes".split(",");
function rateFor(county: string): CountyRate {
  const name = county.replace(/ County$/, "");
  if (name === "Mecklenburg") return "2+0.5+1";
  if (name === "Durham" || name === "Orange") return "2.25+0.5";
  if (name === "Wake") return "2+0.5";
  return local225.includes(name) ? "2.25" : "2";
}
type Row = { county: string; rate: CountyRate; sales: string; use: string };
const fields = [
  ["coin", "Self-service coin sales"], ["card", "Self-service card sales (not deposits)"],
  ["half", "Qualifying coin-operated vending receipts"], ["full", "Fully taxable vending receipts"],
  ["otherExempt", "Other verified exempt receipts"], ["resale", "Documented resale receipts"],
  ["excess", "Excess tax collected (line 14)"],
] as const;
type Fields = Record<typeof fields[number][0], string>;

export function SalesTaxWorksheet() {
  const [month, setMonth] = useState(businessDay().slice(0, 7));
  const [frequency, setFrequency] = useState<"month" | "quarter">("quarter");
  const [data, setData] = useState<TaxSources | null>(null);
  const [values, setValues] = useState<Fields>({ coin: "0", card: "0", half: "0", full: "0", otherExempt: "0", resale: "0", excess: "0" });
  const [rows, setRows] = useState<Row[]>([]);
  const [inclusive, setInclusive] = useState(true);
  const [reviewed, setReviewed] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const invalidate = () => { setData(null); setReviewed(false); setError(""); };
  async function load() {
    invalidate(); setBusy(true);
    try {
      const r = await fetch("/api/revenue/sales-tax?" + new URLSearchParams({ month, frequency }), { cache: "no-store" });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "Unable to load records.");
      const source = d as TaxSources;
      setValues({ coin: dollars(source.coin), card: dollars(source.cardReports), half: dollars(source.vending), full: "0", otherExempt: "0", resale: "0", excess: "0" });
      const groups = source.services;
      setRows([{ county: "Sampson County", rate: "2.25", sales: dollars(groups.find(g => g.county === "Sampson County")?.amount ?? 0), use: "0" },
        ...groups.filter(g => g.county !== "Sampson County").map(g => ({ county: g.county, rate: rateFor(g.county), sales: dollars(g.amount), use: "0" }))]);
      setInclusive(true); setData(source);
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to load records."); }
    finally { setBusy(false); }
  }
  const parsed = Object.fromEntries(fields.map(([k]) => [k, cents(values[k])])) as Record<keyof Fields, number | null>;
  const valid = fields.every(([k]) => parsed[k] !== null) && rows.every(r => r.county.trim() && r.county !== "Unverified location" && cents(r.sales) !== null && cents(r.use) !== null)
    && new Set(rows.map(r => r.county.trim().toLowerCase())).size === rows.length;
  const vending = vendingBasis(parsed.half ?? 0, parsed.full ?? 0, inclusive);
  const bases = rows.map((r, i) => ({ county: r.county, rate: r.rate, receipts: (cents(r.sales) ?? 0) + (i === 0 ? vending.taxable : 0), use: cents(r.use) ?? 0 }));
  const report = e500((parsed.coin ?? 0) + (parsed.card ?? 0) + (parsed.otherExempt ?? 0) + vending.exempt, bases, parsed.resale ?? 0, parsed.excess ?? 0);
  const complete = !!data && data.end <= businessDay();
  const canExport = valid && reviewed && complete;
  const change = (i: number, patch: Partial<Row>) => { setReviewed(false); setRows(old => old.map((r, j) => i === j ? { ...r, ...patch } : r)); };
  function download() {
    if (!data || !canExport) return;
    const records: (string | number)[][] = [
      ["CLW E-500 reviewed worksheet (not a filed return)", data.start, "End exclusive", data.end],
      ["Line", "Description", "Receipts", "Purchases for use", "Tax"],
      [1, "NC gross receipts", dollars(report.gross)], [2, "Resale", dollars(report.resale)], [3, "Exempt", dollars(report.exempt)],
      ...report.lines.map(l => [l.line, l.label, dollars(l.receipts), dollars(l.use), dollars(l.tax)]),
      [13, "State and local tax", "", "", dollars(report.tax)], [14, "Excess collections", "", "", dollars(report.excess)], [15, "Total tax before other adjustments", "", "", dollars(report.total)],
      [], ["Reviewed inputs"], ...fields.map(([k, label]) => [label, values[k]]), ["Vending price includes tax", String(inclusive)],
      [], ["County", "Rate components", "Taxable receipts", "Purchases for use"], ...bases.map(r => [r.county, r.rate, dollars(r.receipts), dollars(r.use)]),
      ["E-536 required", report.e536 ? "Yes" : "No"], [], ["Source record ID", "Date", "Type", "Net amount", "Note", "Gross payment", "Sales tax", "Invoice rate bps"],
      ...data.entries.map(r => [r.id, r.date, r.kind, dollars(r.amount), r.note, r.gross == null ? "" : dollars(r.gross), r.salesTax == null ? "" : dollars(r.salesTax), r.taxRateBps ?? ""]),
    ];
    const escape = (v: string | number) => '"' + String(v).replace(/^[=+@\-]/, m => "'" + m).replace(/"/g, '""') + '"';
    const url = URL.createObjectURL(new Blob([records.map(r => r.map(escape).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a"); a.href = url; a.download = "CLW-E500-" + data.start + ".csv"; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return <div>
    <Header title="Sales & Use Tax" description="North Carolina E-500 filing worksheet" />
    <PageTabs tabs={[{ label: "Revenue", href: "/dashboard/revenue" }, { label: "Expenses", href: "/dashboard/expenses" }, { label: "Utilities", href: "/dashboard/utilities" }, { label: "Reports", href: "/dashboard/reports" }, { label: "Sales Tax", href: "/dashboard/sales-tax" }]} />
    <div className="p-4 sm:p-6 space-y-5 max-w-6xl">
      <Activation />
      <Card><CardContent className="pt-6 flex flex-wrap items-end gap-3">
        <label className="text-sm">Filing frequency<select className="block border rounded-md p-2 mt-1" disabled={busy} value={frequency} onChange={e => { invalidate(); setFrequency(e.target.value as typeof frequency); }}><option value="quarter">Quarterly</option><option value="month">Monthly</option></select></label>
        <label className="text-sm">Month in filing period<Input className="mt-1" type="month" min="2026-07" max={businessDay().slice(0, 7)} value={month} disabled={busy} onChange={e => { invalidate(); setMonth(e.target.value); }} /></label>
        <Button onClick={load} disabled={busy || !month}>{busy ? "Loading…" : "Load worksheet"}</Button>
        <a className="text-blue-700 underline text-sm ml-auto" href="https://www.ncdor.gov/taxes-forms/sales-and-use-tax/sales-and-use-tax-forms-and-certificates/tax-return-forms-schedules/instructions-form-e-500-sales-and-use-tax-return" target="_blank" rel="noreferrer">NCDOR instructions</a>
      </CardContent></Card>
      {error && <p role="alert" className="text-red-700">{error}</p>}
      {data && <>
        <Card><CardHeader><CardTitle>Recorded receipts · {data.start} to {data.end} (end exclusive)</CardTitle></CardHeader><CardContent className="space-y-3">
          {!complete && <p className="text-amber-800 bg-amber-50 p-3 rounded">Open period — preview only. Export is available after the period ends.</p>}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {([["Machine coin collections", data.coin], ["FasCard machine sales reports", data.cardReports], ["Posted card deposits (reference)", data.cardDeposits], ["Pending card deposits (reference)", data.pendingCard], ["Vending collections", data.vending], ["Other / unclassified receipts", data.other]] as const).map(([label, amt]) => <div key={label} className="border rounded-md p-3"><p className="text-sm text-gray-600">{label}</p><p className="text-xl font-semibold">{money(amt)}</p></div>)}
          </div>
          {data.cardReports !== data.cardDeposits && <p className="text-sm text-amber-800">FasCard sales and posted settlements differ by {money(data.cardReports - data.cardDeposits)}. Settlement timing and fees can differ from actual sales; verify gross machine sales before filing.</p>}
          {data.other !== 0 && <p className="text-sm text-amber-800">{money(data.other)} is unclassified and not automatically included. Allocate it to the appropriate verified filing fields.</p>}
          {data.partialReports.length > 0 && <p className="text-amber-800">Cross-period FasCard reports not included: {data.partialReports.join("; ")}. Obtain the period-specific sales figures.</p>}
          <p className="text-sm text-gray-600">Coin and vending use collection dates; payment records use receipt dates. Compare to actual sales for the filing period. Bank deposits, coin changer cash, and vending inventory sales are not added to the worksheet. Refunds in service payments are netted.</p>
          <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr><th className="text-left">Service location</th><th className="text-right">WDF net</th><th className="text-right">Linen net</th><th className="text-right">Tax collected</th><th className="text-right">Legacy gross (review)</th></tr></thead><tbody>{data.services.map(s => <tr key={s.county} className="border-t"><td>{s.county}</td><td className="text-right">{money(s.wdf)}</td><td className="text-right">{money(s.linen)}</td><td className="text-right">{money(s.tax)}</td><td className="text-right">{money(s.legacyGross)}</td></tr>)}</tbody></table></div>
          <details><summary className="cursor-pointer text-sm text-blue-700">Review source records ({data.entries.length})</summary><div className="max-h-72 overflow-auto"><table className="w-full text-xs"><tbody>{data.entries.map(r => <tr key={r.id} className="border-t"><td>{r.date}</td><td>{r.kind}</td><td className="text-right">{money(r.amount)}</td><td className="pl-3">{r.note}</td></tr>)}</tbody></table></div></details>
        </CardContent></Card>
        <Card><CardHeader><CardTitle>Verify filing amounts</CardTitle></CardHeader><CardContent className="space-y-4">
          <p className="text-sm text-gray-600">Starting amounts are estimates from the ledger, not a tax determination. Replace incomplete machine reports with actual gross sales; classify all other receipts. The initial vending amounts assume all vending qualifies for the coin-operated exemption; move any nonqualifying sales into the fully taxable field.</p>
          <div className="grid sm:grid-cols-2 gap-3">{fields.map(([k, label]) => <label key={k} className="text-sm">{label}<Input className="mt-1" inputMode="decimal" value={values[k]} onChange={e => { setReviewed(false); setValues(v => ({ ...v, [k]: e.target.value })); }} /></label>)}</div>
          <label className="text-sm flex items-center gap-2"><input type="checkbox" checked={inclusive} onChange={e => { setInclusive(e.target.checked); setReviewed(false); }} /> Vending prices include sales tax (Sampson, 7%)</label>
          <p className="text-sm">Vending exempt: {money(vending.exempt)} · taxable: {money(vending.taxable)} · embedded tax: {money(vending.embeddedTax)}</p>
          <h3 className="font-semibold">Taxable service and other sales by county</h3>
          <p className="text-sm text-gray-600">New taxed service invoices show tax-exclusive receipts below. Review legacy invoices without tax fields, and remove any separately collected tax from those receipts, verify sourcing/rates for the period, and add any other taxable sales. Enter only purchases owing both state and county use tax; partially taxed purchases need manual handling on the official form. Rates are suggested from July 2026 instructions.</p>
          {rows.map((r, i) => <div key={i} className="grid sm:grid-cols-5 gap-2 items-end">
            <label className="text-sm">County<Input value={r.county} disabled={i === 0} onChange={e => change(i, { county: e.target.value, rate: rateFor(e.target.value) })} /></label>
            <label className="text-sm">Local/transit rate<select className="block w-full border rounded-md p-2" value={r.rate} disabled={i === 0} onChange={e => change(i, { rate: e.target.value as CountyRate })}>{Object.keys(COUNTY_RATES).map(k => <option key={k}>{k}</option>)}</select></label>
            <label className="text-sm">Tax-exclusive sales<Input inputMode="decimal" value={r.sales} onChange={e => change(i, { sales: e.target.value })} /></label>
            <label className="text-sm">Untaxed purchases<Input inputMode="decimal" value={r.use} onChange={e => change(i, { use: e.target.value })} /></label>
            {i !== 0 && <Button variant="outline" onClick={() => { setRows(old => old.filter((_, j) => j !== i)); setReviewed(false); }}>Remove</Button>}
          </div>)}
          <Button variant="outline" onClick={() => { setRows(old => [...old, { county: "", rate: "2", sales: "0", use: "0" }]); setReviewed(false); }}>Add county</Button>
          {!valid && <p role="alert" className="text-red-700">Enter valid nonnegative dollar amounts and distinct, verified county names. Negative/refund-only periods require manual review.</p>}
        </CardContent></Card>
        <Card><CardHeader><CardTitle>E-500 worksheet · {valid ? money(report.total) : "—"} estimated tax</CardTitle></CardHeader><CardContent className="space-y-3">
          {valid && <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr><th className="text-left">Line</th><th className="text-right">Receipts</th><th className="text-right">Use purchases</th><th className="text-right">Tax</th></tr></thead><tbody>
            {([[1, "Gross receipts", report.gross], [2, "Resale", report.resale], [3, "Exempt receipts", report.exempt]] as const).map(([n, label, amount]) => <tr key={n} className="border-t"><td>{n} · {label}</td><td className="text-right">{money(amount)}</td><td/><td/></tr>)}
            {report.lines.map(l => <tr key={l.line} className="border-t"><td>{l.line} · {l.label}</td><td className="text-right">{money(l.receipts)}</td><td className="text-right">{money(l.use)}</td><td className="text-right">{money(l.tax)}</td></tr>)}
            <tr className="border-t"><td>13 · State and county tax</td><td/><td/><td className="text-right">{money(report.tax)}</td></tr><tr><td>14 · Excess collections</td><td/><td/><td className="text-right">{money(report.excess)}</td></tr>
            <tr className="border-t font-bold"><td>15 · Total tax</td><td/><td/><td className="text-right">{money(report.total)}</td></tr>
          </tbody></table></div>}
          {report.e536 && <p className="bg-amber-50 text-amber-800 p-3 rounded">E-536 county schedule required. County taxable bases are included in the export.</p>}
          <p className="text-sm text-gray-600">Lines 16–21 (penalties, interest, credits, prepayments and final payment) are completed in NCDOR. This worksheet does not file or pay tax and does not handle special-rate items.</p>
          <label className="flex gap-2 items-start text-sm"><input type="checkbox" className="mt-1" checked={reviewed} disabled={!valid || !complete} onChange={e => setReviewed(e.target.checked)} /> I verified actual period sales, vending eligibility and tax inclusion, service tax and county sourcing, other receipts, use-tax purchases, and applicable rates. I reconciled any missing reports or collections across periods.</label>
          <div className="flex flex-wrap gap-3"><Button disabled={!canExport} onClick={download}>Export reviewed CSV</Button><a className="text-blue-700 underline text-sm self-center" href="https://www.ncdor.gov/taxes-forms/sales-and-use-tax" target="_blank" rel="noreferrer">File and pay with NCDOR</a></div>
        </CardContent></Card>
      </>}
    </div>
  </div>;
}
