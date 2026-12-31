"use client";

import { useEffect, useMemo, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { formatCurrency } from "@/lib/utils";
import { compareUsage, utilitySeries, type AnalyticsBill, type Receipt, type UtilitySeries } from "@/lib/utility-analytics";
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

function UsageCard({ series }: { series: UtilitySeries }) {
  const item = utilities[series.type as keyof typeof utilities];
  const c = compareUsage(series);
  if (!item) return null;
  const { Icon } = item;
  if (!c) return (
    <Card><CardContent className="p-5">
      <h3 className="flex items-center gap-2 font-semibold"><Icon className="h-4 w-4" style={{ color: item.color }} />{item.label}</h3>
      <p className="mt-3 text-sm text-amber-700">Overlapping billing periods need review. No dependable consumption comparison available.</p>
    </CardContent></Card>
  );
  const { latest } = c;
  const data = series.points.slice(-6).map(p => ({ label: dateLabel(p.end), period: periodLabel(p.start, p.end), daily: p.daily, id: p.id }));
  return (
    <Card className={c.suspectWater || c.watchWater ? "border-amber-300" : ""}>
      <CardHeader className="pb-2">
        <div className="flex items-start justify-between gap-2">
          <CardTitle className="text-sm flex items-center gap-2"><Icon className="h-4 w-4" style={{ color: item.color }} />{item.label}</CardTitle>
          {c.suspectWater ? <Badge variant="warning">Investigate</Badge> : c.watchWater ? <Badge variant="warning">Watch usage</Badge> : c.stale ? <Badge variant="outline">Reading overdue</Badge> : null}
        </div>
        {series.provider && <p className="text-xs text-gray-500">{series.provider}</p>}
      </CardHeader>
      <CardContent className="space-y-3">
        <div>
          <p className="text-2xl font-semibold tabular-nums text-gray-900">{fmt(latest.daily)} <span className="text-sm font-medium text-gray-500">{series.unit}/day</span></p>
          <p className="mt-1 text-xs text-gray-500">{periodLabel(latest.start, latest.end)} · {latest.days} days</p>
          {c.deltaPercent !== null ? <p className={"mt-2 text-sm font-medium " + (c.suspectWater || c.watchWater ? "text-amber-700" : "text-gray-700")}>{signed(c.deltaPercent)} vs prior {c.baselineCount} {c.baselineCount === 1 ? "bill" : "bills"}</p> : <p className="mt-2 text-sm text-gray-500">Building a comparison baseline</p>}
        </div>
        <div className="h-36 min-w-0">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} margin={{ top: 5, right: 5, bottom: 0, left: 0 }}>
              <CartesianGrid vertical={false} strokeDasharray="3 3" stroke="#e5e7eb" />
              <XAxis dataKey="label" tick={{ fontSize: 10 }} />
              <YAxis width={52} tick={{ fontSize: 10 }} tickFormatter={v => fmt(v, 0)} domain={[0, "auto"]} />
              <Tooltip formatter={(v: number) => [fmt(v, 2) + " " + series.unit + "/day", "Daily average"]} labelFormatter={(_label, payload) => payload?.[0]?.payload?.period ?? _label} />
              {c.baselineDaily !== null && <ReferenceLine y={c.baselineDaily} stroke="#64748b" strokeDasharray="4 3" ifOverflow="extendDomain" />}
              <Bar dataKey="daily" radius={[4, 4, 0, 0]}>{data.map(p => <Cell key={p.id} fill={p.id === latest.id && (c.suspectWater || c.watchWater) ? "#d97706" : item.color} opacity={p.id === latest.id ? 1 : 0.5} />)}</Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
        <div className="grid grid-cols-2 gap-x-3 gap-y-3 border-t pt-3 text-sm">
          <div><p className="text-xs text-gray-500">Billed consumption</p><p className="font-medium tabular-nums">{fmt(latest.amount)} {series.unit}</p></div>
          <div><p className="text-xs text-gray-500">Billed cost</p><p className="font-medium tabular-nums">{formatCurrency(latest.cost)}</p></div>
          <div><p className="text-xs text-gray-500">Effective cost / {series.unit}</p><p className="font-medium tabular-nums">{latest.costPerUnit === null ? "—" : "$" + fmt(latest.costPerUnit, 4)}</p></div>
          <div><p className="text-xs text-gray-500">Usage / $100 receipts</p><p className="font-medium tabular-nums">{latest.per100 === null ? "—" : fmt(latest.per100) + " " + series.unit}</p></div>
          {latest.receipts !== null && <div><p className="text-xs text-gray-500">Bill cost / receipts</p><p className="font-medium tabular-nums">{fmt(100 * latest.cost / latest.receipts)}%</p></div>}
          {c.intensityDeltaPercent !== null && <div><p className="text-xs text-gray-500">Usage intensity change</p><p className="font-medium tabular-nums">{signed(c.intensityDeltaPercent)}</p></div>}
        </div>
        {series.excludedOverlaps > 0 && <p className="text-xs text-amber-700">{series.excludedOverlaps} overlapping bills excluded. Review bill history.</p>}
        {series.type === "GAS" && series.unit !== "therms" && <p className="text-xs text-gray-500">Gas volume shown; therms require a billed energy reading or provider conversion factor.</p>}
        {c.stale && <p className="text-xs text-amber-700">Latest service period ended more than 45 days ago.</p>}
      </CardContent>
    </Card>
  );
}

export function UtilityAnalytics({ bills }: { bills: AnalyticsBill[] }) {
  const [receipts, setReceipts] = useState<Receipt[] | null>(null);
  const [receiptError, setReceiptError] = useState(false);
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
  const water = series.filter(s => s.type === "WATER");
  const alerts = water.flatMap(s => { const c = compareUsage(s); return c && (c.suspectWater || c.watchWater) ? [{ key: s.key, provider: s.provider, ...c }] : []; });
  const serious = alerts.some(a => a.suspectWater);
  const comparedWater = water.some(s => { const c = compareUsage(s); return c !== null && c.baselineDaily !== null && !c.stale; });
  return (
    <section aria-label="Utility analytics" className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h2 className="text-lg font-semibold text-gray-900">Consumption &amp; efficiency</h2>
        <span className="text-xs text-gray-500">Actual billed service periods · daily averages</span>
      </div>
      <Card className={alerts.length ? "border-amber-300 bg-amber-50" : "border-blue-100 bg-blue-50/60"}>
        <CardContent className="p-4 flex gap-3">
          {alerts.length ? <AlertTriangle className="h-5 w-5 shrink-0 text-amber-700 mt-0.5" /> : <Droplets className="h-5 w-5 shrink-0 text-blue-600 mt-0.5" />}
          <div className="min-w-0 space-y-1">
            <h3 className="font-semibold text-gray-900">{serious ? "Water usage anomaly — investigate possible leak" : alerts.length ? "Water usage increasing — watch for a leak" : comparedWater ? "No unusual increase in latest comparable water bill" : "Water leak screening — insufficient current bill history"}</h3>
            {alerts.map(a => <p key={a.key} className="text-sm text-amber-900">
              {a.provider ? a.provider + ": " : ""}{fmt(a.latest.daily)} gal/day vs {fmt(a.baselineDaily ?? 0)} gal/day baseline (prior {a.baselineCount} {a.baselineCount === 1 ? "bill" : "bills"})
              {a.deltaPercent !== null ? " (" + signed(a.deltaPercent) + ")" : ""}. Estimated excess {fmt(a.excessDaily ?? 0)} gal/day
              {" — " + fmt((a.excessDaily ?? 0) * a.latest.days, 0) + " additional gallons over the bill period, equivalent to " + fmt((a.excessDaily ?? 0) / 1440, 2) + " gal/min if continuous."}
              {a.stale ? " This is a historical bill, not current flow." : ""}
              {a.intensityDeltaPercent !== null ? " Water use per $100 recorded receipts changed " + signed(a.intensityDeltaPercent) + "." : ""}
            </p>)}
            <p className="text-xs text-gray-600">A 10% increase triggers a watch; 25% triggers investigation. Based on up to three prior comparable bills. Verify unexpected usage with the utility and consider changes in customer activity or estimated readings. Billing data cannot confirm or rule out a current leak.</p>
          </div>
        </CardContent>
      </Card>
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        {(["WATER", "GAS", "ELECTRIC"] as const).flatMap(type => {
          const matches = series.filter(s => s.type === type);
          if (matches.length) return matches.map(s => <UsageCard key={s.key} series={s} />);
          const { Icon, label, color } = utilities[type];
          return [<Card key={type}><CardContent className="p-5"><h3 className="flex gap-2 items-center font-semibold"><Icon className="h-4 w-4" style={{ color }} />{label}</h3><p className="mt-3 text-sm text-gray-500">No valid completed billing period with usage entered.</p></CardContent></Card>];
        })}
      </div>
      <p className="text-xs text-gray-500">{receiptError ? "Receipt comparison unavailable. Consumption and cost figures are still shown. " : ""}Receipt ratios use recorded collections, posted card receipts and service payments within the bill period (not exact machine activity). Effective unit cost includes fixed charges. Water CCF/HCF is converted to US gallons; sewer is not treated as additional water consumption. Dashed lines mark the prior-period baseline.</p>
    </section>
  );
}
