"use client";

import { useEffect, useMemo, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { formatCurrency } from "@/lib/utils";
import { matchedSewerCost, utilitySeries, type AnalyticsBill, type Receipt, type UtilitySeries, type UtilityPoint } from "@/lib/utility-analytics";
import { evaluateUtility, reviewForPoint, type UtilityReview, type UtilityReviewDecision, type UtilityEvaluation } from "@/lib/utility-investigations";
import { reportRevenue, postedCardReceipts, type RevenueEntry, type CardDeposit } from "@/lib/revenue-reports";
import { AlertTriangle, Droplets, Flame, Zap } from "lucide-react";
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, ReferenceLine, Cell } from "recharts";

const fmt = (n: number, max = 1) => n.toLocaleString("en-US", { maximumFractionDigits: max });
const signed = (n: number) => (n >= 0 ? "+" : "") + fmt(n) + "%";
const dateLabel = (day: string) => new Date(day + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const periodLabel = (start: string, end: string) => dateLabel(start) + " – " + dateLabel(end) + ", " + end.slice(0, 4);
const utilities = {
  WATER: { label: "Water", Icon: Droplets, color: "#2563eb" },
  GAS: { label: "Natural gas", Icon: Flame, color: "#ea580c" },
  ELECTRIC: { label: "Electricity", Icon: Zap, color: "#ca8a04" },
} as const;

const decisionLabel: Record<string, string> = {
  NORMAL: "Normal usage — update baseline",
  REPAIRED: "Resolved — issue addressed",
  EXCLUDE: "Not comparable — exclude from baseline",
  REOPEN: "Reopen review",
};

function ReviewControl({ point, previous, onSaved }: { point: UtilityPoint; previous: UtilityReview | null; onSaved: (r: UtilityReview) => void }) {
  const [expanded, setExpanded] = useState(false);
  const normalEligible = point.days >= 20 && point.days <= 45 && point.daily > 0;
  const [decision, setDecision] = useState<UtilityReviewDecision>(normalEligible ? "NORMAL" : "EXCLUDE");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save() {
    setBusy(true); setError("");
    try {
      const res = await fetch("/api/utilities/reviews", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ billId: point.id, version: point.version, decision, note }) });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "Could not save review.");
      onSaved(body); setExpanded(false); setNote("");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not save review."); }
    finally { setBusy(false); }
  }
  return <div className="space-y-2">
    {!expanded ? <Button size="sm" variant="outline" onClick={() => { setDecision(previous && previous.decision !== "REOPEN" ? "REOPEN" : normalEligible ? "NORMAL" : "EXCLUDE"); setExpanded(true); }}>
      {previous && previous.decision !== "REOPEN" ? "Change review" : "Review / resolve"}
    </Button> : <div className="space-y-2 rounded-md border bg-white p-3 text-sm">
      <p className="font-medium">{periodLabel(point.start, point.end)}</p>
      <label className="block text-xs text-gray-600">Outcome
        <select className="mt-1 block w-full rounded-md border p-2 text-sm text-gray-900" value={decision} onChange={e => setDecision(e.target.value as UtilityReviewDecision)}>
          {Object.entries(decisionLabel).filter(([value]) => (value !== "REOPEN" || !!previous) && (value !== "NORMAL" || normalEligible)).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      <textarea className="block w-full rounded-md border p-2 text-sm" aria-label="Review note" placeholder="Optional notes" maxLength={1000} rows={2} value={note} onChange={e => setNote(e.target.value)} />
      {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
      <div className="flex flex-wrap gap-2"><Button size="sm" disabled={busy} onClick={save}>{busy ? "Saving…" : "Save review"}</Button><Button size="sm" variant="ghost" disabled={busy} onClick={() => setExpanded(false)}>Cancel</Button></div>
    </div>}
  </div>;
}

function UsageCard({ series, evaluation, reviews, onSaved, sewerCost }: { series: UtilitySeries; evaluation: UtilityEvaluation; reviews: UtilityReview[] | null; onSaved: (r: UtilityReview) => void; sewerCost: number | null }) {
  const item = utilities[series.type as keyof typeof utilities];
  const c = evaluation.comparison;
  if (!item) return null;
  const { Icon } = item;
  if (!c) return (
    <Card><CardContent className="p-5">
      <h3 className="flex items-center gap-2 font-semibold"><Icon className="h-4 w-4" style={{ color: item.color }} />{item.label}</h3>
      <p className="mt-3 text-sm text-amber-700">Overlapping billing periods need review. No dependable consumption comparison available.</p>
    </CardContent></Card>
  );
  const { latest } = c;
  const current = reviews !== null ? evaluation.current : null;
  const active = !!current;
  const previous = evaluation.latestReview;
  const historical = evaluation.findings.some(f => f.status === "open") && !active;
  const data = series.points.slice(-6).map(p => ({ label: dateLabel(p.end), period: periodLabel(p.start, p.end), daily: p.daily, id: p.id }));
  return (
    <Card className={active ? "border-amber-300" : ""}>
      <CardHeader className="pb-2">
        <div className="flex items-start justify-between gap-2">
          <CardTitle className="text-sm flex items-center gap-2"><Icon className="h-4 w-4" style={{ color: item.color }} />{item.label}</CardTitle>
          {current ? <Badge variant="warning">{current.severity === "investigate" ? "Investigate" : "Watch usage"}</Badge> :
            evaluation.needsBill ? <Badge variant="outline">New bill needed</Badge> :
            previous && previous.decision !== "REOPEN" ? <Badge variant="secondary">Reviewed</Badge> :
            !evaluation.baselineReady ? <Badge variant="outline">Learning baseline</Badge> : null}
        </div>
        {series.provider && <p className="text-xs text-gray-500">{series.provider}{series.accountSuffix ? " · ••••" + series.accountSuffix : ""}</p>}
      </CardHeader>
      <CardContent className="space-y-3">
        <div>
          <p className="text-2xl font-semibold tabular-nums text-gray-900">{fmt(latest.daily)} <span className="text-sm font-medium text-gray-500">{series.unit}/day</span></p>
          <p className="mt-1 text-xs text-gray-500">{periodLabel(latest.start, latest.end)} · {latest.days} days</p>
          {c.deltaPercent !== null ? <p className={"mt-2 text-sm font-medium " + (active ? "text-amber-700" : "text-gray-700")}>{signed(c.deltaPercent)} vs prior {c.baselineCount} {c.baselineCount === 1 ? "bill" : "bills"}</p> : <p className="mt-2 text-sm text-gray-500">{evaluation.baselineReady ? "Baseline established for the next bill" : "Learning comparable billing periods"}</p>}
        </div>
        <div className="h-36 min-w-0">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} margin={{ top: 5, right: 5, bottom: 0, left: 0 }}>
              <CartesianGrid vertical={false} strokeDasharray="3 3" stroke="#e5e7eb" />
              <XAxis dataKey="label" tick={{ fontSize: 10 }} />
              <YAxis width={52} tick={{ fontSize: 10 }} tickFormatter={v => fmt(v, 0)} domain={[0, "auto"]} />
              <Tooltip formatter={(v: number) => [fmt(v, 2) + " " + series.unit + "/day", "Daily average"]} labelFormatter={(_label, payload) => payload?.[0]?.payload?.period ?? _label} />
              {c.baselineDaily !== null && <ReferenceLine y={c.baselineDaily} stroke="#64748b" strokeDasharray="4 3" ifOverflow="extendDomain" />}
              <Bar dataKey="daily" radius={[4, 4, 0, 0]}>{data.map(p => <Cell key={p.id} fill={p.id === latest.id && active ? "#d97706" : item.color} opacity={p.id === latest.id ? 1 : 0.5} />)}</Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
        <div className="grid grid-cols-2 gap-x-3 gap-y-3 border-t pt-3 text-sm">
          <div><p className="text-xs text-gray-500">Billed consumption</p><p className="font-medium tabular-nums">{fmt(latest.amount)} {series.unit}</p></div>
          <div><p className="text-xs text-gray-500">Billed cost</p><p className="font-medium tabular-nums">{formatCurrency(latest.cost)}</p></div>
          <div><p className="text-xs text-gray-500">Effective cost / {series.unit}</p><p className="font-medium tabular-nums">{latest.costPerUnit === null ? "—" : "$" + fmt(latest.costPerUnit, 4)}</p></div>
          <div><p className="text-xs text-gray-500">Usage / $100 receipts</p><p className="font-medium tabular-nums">{latest.per100 === null ? "—" : fmt(latest.per100) + " " + series.unit}</p></div>
          {latest.receipts !== null && <div><p className="text-xs text-gray-500">Bill cost / receipts</p><p className="font-medium tabular-nums">{fmt(100 * latest.cost / latest.receipts)}%</p></div>}
          {sewerCost !== null && <><div><p className="text-xs text-gray-500">Related sewer charge</p><p className="font-medium tabular-nums">{formatCurrency(sewerCost)}{latest.cost > 0 ? " (" + fmt(sewerCost / latest.cost * 100) + "% of water bill)" : ""}</p></div><div><p className="text-xs text-gray-500">Combined water + sewer</p><p className="font-medium tabular-nums">{formatCurrency(latest.cost + sewerCost)}</p></div></>}
          {c.intensityDeltaPercent !== null && <div><p className="text-xs text-gray-500">Usage intensity change</p><p className="font-medium tabular-nums">{signed(c.intensityDeltaPercent)}</p></div>}
        </div>
        {series.excludedOverlaps > 0 && <p className="text-xs text-amber-700">{series.excludedOverlaps} overlapping bills excluded. Review bill history.</p>}
        {series.type === "GAS" && series.unit !== "therms" && <p className="text-xs text-gray-500">Gas volume shown; therms require a billed energy reading or provider conversion factor.</p>}
        {evaluation.needsBill && <p className="text-xs text-gray-600">{historical ? "Historical exception — awaiting a comparable new bill." : "A newer complete, comparable bill is needed for current assessment."}</p>}
        {previous && previous.decision !== "REOPEN" && <p className="text-xs text-gray-600">{decisionLabel[previous.decision]}{previous.note ? " · " + previous.note : ""}</p>}
        {reviews !== null && <ReviewControl key={latest.version + latest.id} point={latest} previous={previous} onSaved={onSaved} />}
        {reviews !== null && (evaluation.findings.length > 0 || series.points.length > 1) && <details className="border-t pt-3">
          <summary className="cursor-pointer text-sm font-medium text-gray-700">Investigation &amp; bill review history</summary>
          <div className="mt-3 space-y-3">
            {evaluation.findings.slice().reverse().map(f => <div key={f.first.id} className="rounded-md border p-3 text-xs space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2"><span className="font-medium">{periodLabel(f.first.start, f.latest.end)}</span><Badge variant={f.status === "open" && active ? "warning" : "outline"}>{f.status === "normalized" ? "Auto-closed" : f.status === "reviewed" ? "Reviewed" : active ? "Open" : "Awaiting bill"}</Badge></div>
              <p>{fmt(f.latest.daily)} {series.unit}/day vs {fmt(f.baselineDaily)} expected.</p>
              {f.status === "normalized" && f.closedBy && <p>Usage returned to range in the bill ending {dateLabel(f.closedBy.end)}.</p>}
              {f.review && <p>{decisionLabel[f.review.decision]}{f.review.note ? " · " + f.review.note : ""}</p>}
            </div>)}
            {series.points.slice(0, -1).reverse().map(p => { const r = reviewForPoint(p, reviews); return <div key={p.id} className="space-y-1 border-t pt-2 text-xs">
              <p>{periodLabel(p.start, p.end)} · {fmt(p.daily)} {series.unit}/day{r && r.decision !== "REOPEN" ? " · " + decisionLabel[r.decision] : ""}</p>
              <ReviewControl point={p} previous={r} onSaved={onSaved} />
            </div>; })}
          </div>
        </details>}
      </CardContent>
    </Card>
  );
}

export function UtilityAnalytics({ bills }: { bills: AnalyticsBill[] }) {
  const [receipts, setReceipts] = useState<Receipt[] | null>(null);
  const [receiptError, setReceiptError] = useState(false);
  const [reviews, setReviews] = useState<UtilityReview[] | null>(null);
  const [reviewError, setReviewError] = useState(false);
  useEffect(() => {
    let active = true;
    fetch("/api/utilities/reviews").then(r => { if (!r.ok) throw new Error("Reviews unavailable"); return r.json(); })
      .then(data => { if (active) setReviews(data); }).catch(() => { if (active) setReviewError(true); });
    return () => { active = false; };
  }, []);
  const onSaved = (review: UtilityReview) => setReviews(prev => [review, ...(prev ?? [])]);
  useEffect(() => {
    let active = true;
    const read = async (url: string) => {
      const res = await fetch(url);
      if (!res.ok) throw new Error("Receipt data unavailable");
      return res.json();
    };
    Promise.all([read("/api/revenue"), read("/api/revenue/service-receipts"), read("/api/revenue/card-deposits")])
      .then(([revenue, services, ledger]: [RevenueEntry[], RevenueEntry[], { deposits: CardDeposit[] }]) => {
        if (active) setReceipts([...reportRevenue([...revenue, ...services]), ...postedCardReceipts(ledger.deposits)]);
      }).catch(() => { if (active) setReceiptError(true); });
    return () => { active = false; };
  }, []);
  const series = useMemo(() => utilitySeries(bills, receipts).filter(s => s.type in utilities), [bills, receipts]);
  const evaluations = useMemo(() => series.map(s => ({ series: s, evaluation: evaluateUtility(s, reviews ?? []) })), [series, reviews]);
  const alerts = reviews === null ? [] : evaluations.filter(e => e.evaluation.current);
  const awaiting = evaluations.filter(e => e.evaluation.needsBill).length;
  const ready = evaluations.filter(e => e.evaluation.baselineReady && !e.evaluation.needsBill).length;
  return (
    <section aria-label="Utility analytics" className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h2 className="text-lg font-semibold text-gray-900">Consumption &amp; efficiency</h2>
        <span className="text-xs text-gray-500">Actual billed service periods · daily averages</span>
      </div>
      <Card className={alerts.length ? "border-amber-300 bg-amber-50" : ""}>
        <CardContent className="p-4 flex gap-3">
          {alerts.length ? <AlertTriangle className="h-5 w-5 shrink-0 text-amber-700 mt-0.5" /> : <Zap className="h-5 w-5 shrink-0 text-gray-500 mt-0.5" />}
          <div className="min-w-0 space-y-1">
            <h3 className="font-semibold text-gray-900">{reviewError ? "Review status unavailable" : reviews === null ? "Loading review status…" : alerts.length ? alerts.length + (alerts.length === 1 ? " current usage exception" : " current usage exceptions") : ready ? "No current usage exceptions" : "Learning utility baselines"}</h3>
            {alerts.map(({ series: s, evaluation: e }) => <p key={s.key} className="text-sm text-amber-900">{utilities[s.type as keyof typeof utilities].label}{s.provider ? " · " + s.provider : ""}: {fmt(e.current!.latest.daily)} {s.unit}/day vs {fmt(e.current!.baselineDaily)} expected.</p>)}
            {awaiting > 0 && <p className="text-xs text-gray-600">{awaiting} {awaiting === 1 ? "series needs" : "series need"} a newer comparable bill.</p>}
            {reviewError && <p className="text-xs text-red-700">Refresh to load reviews before assessing exceptions.</p>}
          </div>
        </CardContent>
      </Card>
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        {(["WATER", "GAS", "ELECTRIC"] as const).flatMap(type => {
          const matches = series.filter(s => s.type === type);
          if (matches.length) return matches.map(s => <UsageCard key={s.key} series={s} evaluation={evaluations.find(e => e.series.key === s.key)!.evaluation} reviews={reviews} onSaved={onSaved} sewerCost={s.type === "WATER" && s.points.length ? matchedSewerCost(bills, s.points.at(-1)!.id) : null} />);
          const { Icon, label, color } = utilities[type];
          return [<Card key={type}><CardContent className="p-5"><h3 className="flex gap-2 items-center font-semibold"><Icon className="h-4 w-4" style={{ color }} />{label}</h3><p className="mt-3 text-sm text-gray-500">No valid completed billing period with usage entered.</p></CardContent></Card>];
        })}
      </div>
      <p className="text-xs text-gray-500">{receiptError ? "Receipt comparison unavailable. Consumption and cost figures are still shown. " : ""}Receipt ratios use recorded collections, posted card receipts and service payments within the bill period (not exact machine activity). Effective unit cost includes fixed charges. Water CCF/HCF is converted to US gallons. Sewer charges are linked to matching water bills, not counted as extra consumption. Dashed lines mark the learned baseline. Older exceptions remain in review history.</p>
    </section>
  );
}
