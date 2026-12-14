"use client";
import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
type Config = { active: boolean; effectiveDate: string | null; today: string };
export function Activation() {
  const [config, setConfig] = useState<Config | null>(null);
  const [date, setDate] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    fetch("/api/wdf/tax-config", { cache: "no-store" }).then(async r => { const d = await r.json(); if (!r.ok) throw new Error(d.message); setConfig(d); setDate(d.effectiveDate ?? d.today); }).catch(e => setError(e.message || "Unable to load tax setup."));
  }, []);
  async function save() {
    if (!config || !confirmed || !date) return;
    setBusy(true); setError("");
    try {
      const r = await fetch("/api/wdf/tax-config", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ effectiveDate: date, confirmed, expectedDate: config.effectiveDate }) });
      const d = await r.json(); if (!r.ok) throw new Error(d.message);
      setConfig(d); setConfirmed(false);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return <Card><CardHeader><CardTitle>Service tax collection</CardTitle></CardHeader><CardContent className="space-y-3">
    {error && <p role="alert" className="text-red-700">{error}</p>}
    {!config ? <p className="text-sm">Loading tax setup…</p> : config.active ? <p className="text-green-700 font-semibold">Active since {config.effectiveDate}. New WDF and linen invoices add sales tax.</p> : <>
      <p className="text-sm text-gray-600">{config.effectiveDate ? "Scheduled for " + config.effectiveDate : "Not activated."} New invoices will add tax to current prices beginning on the selected date. Prior invoices stay unchanged. Review historical tax due separately.</p>
      <label className="block text-sm max-w-xs">Effective date<Input type="date" min={config.today} value={date} onChange={e => { setDate(e.target.value); setConfirmed(false); }} /></label>
      <label className="flex items-start gap-2 text-sm"><input className="mt-1" type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />I have confirmed registration, reviewed negotiated contracts and verified the applicable NC rates. I authorize adding tax to new invoices on this date.</label>
      <Button onClick={save} disabled={busy || !confirmed || date < config.today}>{busy ? "Saving…" : "Set effective date"}</Button>
    </>}
    <p className="text-xs text-gray-500">Rates use the NCDOR general tax schedule effective July 2026. Verify any later changes. This setting does not register the business or retroactively calculate tax.</p>
  </CardContent></Card>;
}
