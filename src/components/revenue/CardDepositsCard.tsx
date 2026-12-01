"use client";

import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatCurrency } from "@/lib/utils";
import { format } from "date-fns";

type Deposit = { id: string; observedDate: string; postedDate: string | null; amount: number; reference: string | null; notes: string | null };
type Ledger = { deposits: Deposit[]; postedTotal: number; pendingTotal: number };
export function CardDepositsCard({ isOwner, coinTotal }: { isOwner: boolean; coinTotal: number }) {
  const [ledger, setLedger] = useState<Ledger | null>(null);
  const [date, setDate] = useState(format(new Date(), "yyyy-MM-dd"));
  const [amount, setAmount] = useState("");
  const [reference, setReference] = useState("");
  const [pending, setPending] = useState(false);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function reload() {
    try {
      const res = await fetch("/api/revenue/card-deposits");
      if (!res.ok) throw new Error("Could not load card deposit ledger.");
      setLedger(await res.json());
    } catch (e) { setError(e instanceof Error ? e.message : "Could not load card deposits."); }
  }
  useEffect(() => { void reload(); }, []);
  async function save(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError("");
    try {
      const res = await fetch("/api/revenue/card-deposits", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ deposits: [{ date, amount, reference, pending, pendingId }] }) });
      if (!res.ok) throw new Error((await res.json()).error ?? "Could not save.");
      setAmount(""); setReference(""); setPending(false); setPendingId(null); await reload();
    } catch (e) { setError(e instanceof Error ? e.message : "Could not save."); }
    finally { setBusy(false); }
  }
  return <Card>
    <CardHeader><CardTitle>FasCard Bank Deposits</CardTitle><p className="text-sm text-gray-500">Actual card receipts, separate from machine-start reports and quarter collections. Record separately invoiced fees under Expenses.</p></CardHeader>
    <CardContent className="space-y-4">
      {ledger && <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>Posted <strong className="block text-xl">{formatCurrency(ledger.postedTotal)}</strong></div>
        <div>Pending <strong className="block text-xl">{formatCurrency(ledger.pendingTotal)}</strong></div>
        <div>Coin + posted card collections <strong className="block text-xl">{formatCurrency(coinTotal + ledger.postedTotal)}</strong></div>
      </div>}
      {isOwner && <form onSubmit={save} className="flex flex-wrap items-end gap-3">
        <div><Label htmlFor="card-date">{pending ? "Observed date" : "Posted date"}</Label><Input id="card-date" type="date" required value={date} onChange={e => setDate(e.target.value)} /></div>
        <div><Label htmlFor="card-amount">Amount ($)</Label><Input id="card-amount" type="number" min="0.01" step="0.01" required disabled={!!pendingId} value={amount} onChange={e => setAmount(e.target.value)} /></div>
        <div><Label htmlFor="card-ref">Bank reference (optional)</Label><Input id="card-ref" value={reference} onChange={e => setReference(e.target.value)} /></div>
        {!pendingId && <label className="flex items-center gap-2 pb-2 text-sm"><input type="checkbox" checked={pending} onChange={e => setPending(e.target.checked)} /> Pending</label>}
        <Button disabled={busy}>{pendingId ? "Mark posted" : "Add deposit"}</Button>
        {pendingId && <Button type="button" variant="outline" onClick={() => { setPendingId(null); setAmount(""); setReference(""); }}>Cancel</Button>}
      </form>}
      {error && <p role="alert" className="text-red-600 text-sm">{error}</p>}
      <div className="overflow-x-auto"><table className="w-full text-sm text-left"><thead><tr className="border-b"><th>Date</th><th>Amount</th><th>Status</th><th>Reference</th><th /></tr></thead><tbody>
        {ledger?.deposits.map(d => <tr key={d.id} className="border-b"><td className="py-2">{(d.postedDate ?? d.observedDate).slice(0, 10)}</td><td>{formatCurrency(d.amount)}</td><td>{d.postedDate ? "Posted" : "Pending"}</td><td>{d.reference ?? "—"}</td><td>{isOwner && !d.postedDate && <Button variant="outline" size="sm" onClick={() => { setPendingId(d.id); setPending(false); setAmount(d.amount.toFixed(2)); setReference(d.reference ?? ""); setDate(format(new Date(), "yyyy-MM-dd")); }}>Reconcile</Button>}</td></tr>)}
      </tbody></table>{ledger?.deposits.length === 0 && <p className="text-gray-500 py-3">No card deposits recorded yet.</p>}</div>
    </CardContent>
  </Card>;
}
