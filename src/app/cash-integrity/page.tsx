import { getServerSession } from "next-auth";
import { notFound } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { cashIntegrity } from "@/lib/cash-integrity";
import { isBusinessDate } from "@/lib/fascardReportPeriods";

export const dynamic = "force-dynamic";
const money = (v:number|null) => v===null?"Not enough data":v.toLocaleString("en-US",{style:"currency",currency:"USD"});
export default async function CashIntegrityPage({searchParams}:{searchParams:Promise<{baselineThrough?:string}>}) {
  const session=await getServerSession(authOptions);
  if (!session || (session.user as {role?:string}).role!=="OWNER") notFound();
  const p=await searchParams;
  const baseline=p.baselineThrough&&isBusinessDate(p.baselineThrough)?p.baselineThrough:null;
  const report=await cashIntegrity(undefined,baseline);
  return <main className="mx-auto max-w-4xl space-y-6 p-5">
    <h1 className="text-2xl font-bold">Cash Integrity</h1>
    <p>Owner-only review of linked washer/dryer quarter pulls and non-revenue changer cash. Variance is a screening signal, not proof of theft.</p>
    <form className="flex flex-wrap items-end gap-3">
      <label className="grid gap-1">Last day of owner baseline<input className="rounded border p-2 text-black" type="date" name="baselineThrough" defaultValue={baseline??""} required /></label>
      <button className="rounded border px-4 py-2" type="submit">Compare</button>
    </form>
    <section className="grid gap-3 sm:grid-cols-2">
      {[["Matched collections",String(report.matchedCollections)],["Average quarters minus changer",money(report.averageQuartersMinusChanger)],["Last 7 days",money(report.rolling7Days.averageDifference)],["Last 30 days",money(report.rolling30Days.averageDifference)],["Baseline sample",String(report.baseline.count)],["Post-baseline sample",String(report.postBaseline.count)]].map(([label,value])=><div key={label} className="rounded border p-4"><p className="text-sm">{label}</p><p className="text-xl font-semibold">{value}</p></div>)}
    </section>
    <section className="rounded border p-4"><h2 className="font-bold">Review status</h2><p>{report.status==="review"?"Variance shift needs review":report.status==="within_threshold"?"Within provisional screening threshold":"Insufficient comparison evidence"}</p><p>{report.reviewNote}</p><p>Unmatched pulls: {report.unmatchedCoinCollections} quarter, {report.unmatchedChangerCollections} changer; unlinked rows: {report.unlinkedCoinRows} coin, {report.unlinkedCashRows} cash. Unidentified/shared collectors: {report.unidentifiedCollections}.</p></section>
    <section><h2 className="text-lg font-bold">By recorded collector</h2>{report.byCollector.map(c=><p key={c.collector}>{c.collector}: {c.count} matched pulls, average difference {money(c.averageDifference)}</p>)}</section>
    <section><h2 className="text-lg font-bold">Linked collection history</h2><div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr><th>Date</th><th>Collector</th><th>Quarters</th><th>Changer</th><th>Difference</th></tr></thead><tbody>{report.collections.map((c,i)=><tr key={i} className="border-t"><td>{c.date}</td><td>{c.collectors.join(", ")||"Unknown"}</td><td>{money(c.quarters)}</td><td>{money(c.changerCash)}</td><td>{money(c.difference)}</td></tr>)}</tbody></table></div></section>
  </main>;
}
