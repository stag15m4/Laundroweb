"use client";

import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatCurrency } from "@/lib/utils";
import { businessDay } from "@/lib/business-calendar";

export type Deposit = { id: string; observedDate: string; postedDate: string | null; amount: number; reference: string | null; notes: string | null };
export type Ledger = { deposits: Deposit[]; postedTotal: number; pendingTotal: number };
export function CardDepositsCard({ isOwner, coinTotal, ledger, onLoad, selected, clearSelection }: {
  isOwner: boolean; coinTotal: number; ledger: Ledger | null; onLoad: (data: Ledger) => void;
  selected: Deposit | null; clearSelection: () => void;
}) {
  const [date, setDate] = useState(businessDay());
  const [amount, setAmount] = useState("");
  const [reference, setReference] = useState("");
  const [pending, setPending] = useState(false);
  const pendingId = selected?.id ?? null;
  useEffect(() => {
    if (!selected) return;
    setPending(false);
    setAmount(selected.amount.toFixed(2));
    setReference(selected.reference ?? "");
    setDate(businessDay());
    document.getElementById("card-date")?.focus();
  }, [selected]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function reload() {
    try {
      const res = await fetch("/api/revenue/card-deposits");
      if (!res.ok) throw new Error("Could not load card deposit ledger.");
      onLoad(await res.json());
    } catch (e) { setError(e instanceof Error ? e.message : "Could not load card deposits."); }
  }
  useEffect(() => { void reload(); }, []);
  async function save(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError("");
    try {
      const res = await fetch("/api/revenue/card-deposits", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ deposits: [{ date, amount, reference, pending, pendingId }] }) });
      if (!res.ok) throw new Error((await res.json()).error ?? "Could not save.");
      setAmount(""); setReference(""); setPending(false); clearSelection(); await reload();
    } catch (e) { setError(e instanceof Error ? e.message : "Could not save."); }
    finally { setBusy(false); }
  }
  return <Card>
    <CardHeader><CardTitle>FasCard Bank Deposits</CardTitle><p className="text-sm text-gray-500">Actual card receipts, separate from machine-start reports and quarter collections. Record separately invoiced fees under Expenses.</p></CardHeader>
    <CardContent className="space-y-4">
      {ledger && <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>Posted <strong className="block text-xl text-green-600">{formatCurrency(ledger.postedTotal)}</strong></div>
        <div>Pending <strong className="block text-xl text-green-600">{formatCurrency(ledger.pendingTotal)}</strong></div>
        <div>Coin + posted card collections <strong className="block text-xl text-green-600">{formatCurrency(coinTotal + ledger.postedTotal)}</strong></div>
      </div>}
      {isOwner && <form onSubmit={save} className="flex flex-wrap items-end gap-3">
        <div><Label htmlFor="card-date">{pending ? "Observed date" : "Posted date"}</Label><Input id="card-date" type="date" required value={date} onChange={e => setDate(e.target.value)} /></div>
        <div><Label htmlFor="card-amount">Amount ($)</Label><Input id="card-amount" type="number" min="0.01" step="0.01" required disabled={!!pendingId} value={amount} onChange={e => setAmount(e.target.value)} /></div>
        <div><Label htmlFor="card-ref">Bank reference (optional)</Label><Input id="card-ref" value={reference} onChange={e => setReference(e.target.value)} /></div>
        {!pendingId && <label className="flex items-center gap-2 pb-2 text-sm"><input type="checkbox" checked={pending} onChange={e => setPending(e.target.checked)} /> Pending</label>}
        <Button disabled={busy}>{pendingId ? "Mark posted" : "Add deposit"}</Button>
        {pendingId && <Button type="button" variant="outline" onClick={() => { clearSelection(); setAmount(""); setReference(""); }}>Cancel</Button>}
      </form>}
      {error && <p role="alert" className="text-red-600 text-sm">{error}</p>}
    </CardContent>
  </Card>;
}
