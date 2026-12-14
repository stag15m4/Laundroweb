"use client";

import { Fragment, useEffect, useState } from "react";
import { useSession } from "next-auth/react";
import { Header } from "@/components/layout/Header";
import { CollectQuartersDialog } from "@/components/revenue/CollectQuartersDialog";
import { DailyReportDialog } from "@/components/revenue/DailyReportDialog";
import { CashOnHandCard } from "@/components/revenue/CashOnHandCard";
import { CardDepositsCard, type Deposit, type Ledger } from "@/components/revenue/CardDepositsCard";
import { PageTabs } from "@/components/layout/PageTabs";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { formatCurrency, formatDate } from "@/lib/utils";
import { moneySum } from "@/lib/money";
import { allocateCardReceipts } from "@/lib/card-allocation";
import { businessDay, businessZone, businessDayStart, nextBusinessDay } from "@/lib/business-calendar";
import { reportPeriodFromId } from "@/lib/fascardReportPeriods";
import { buildRevenueCsv, buildRevenuePdf, type RevenueExportData } from "@/lib/revenue-export";
import { Plus, Trash2, Pencil, DollarSign, ChevronDown, ChevronRight, Download } from "lucide-react";
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from "recharts";
import { format, startOfMonth, startOfYear, subMonths, eachDayOfInterval, endOfMonth } from "date-fns";

type RevenueEntry = {
  id: string;
  date: string;
  amount: string;
  source: string;
  notes: string | null;
  collectedBy: string | null;
  machine: { id: string; name: string; type?: string } | null;
  machineType: string | null;
  collectionId: string | null;
};

type ChangerLog = { id: string; date: string; amount: string; collectionId: string | null };

type Machine = { id: string; name: string; type: string };

// One Collect Quarters or Collect Vending Revenue round writes several
// RevenueEntry rows (one per machine) plus, for a quarters round, a
// CoinChangerLog row -- all sharing one collectionId. Grouping them back
// together here is what turns "9 scattered rows" into "one pull, one
// total", with the breakdown still one click away.
type DisplayRow =
  | { kind: "deposit"; date: string; deposit: Deposit }
  | { kind: "single"; date: string; entry: RevenueEntry }
  | {
      kind: "group";
      date: string;
      collectionId: string;
      total: number;
      sourceLabel: string;
      collectedBy: string | null;
      entries: RevenueEntry[];
      changerAmount: number | null;
    };

function SourceBadge({ label }: { label: string }) {
  const vending = label === "VENDING" || label === "Vending";
  return <Badge variant={vending ? "warning" : "secondary"} className={label === "FasCard" ? "bg-blue-100 text-blue-800" : undefined}>
    {vending ? "Vending" : label}
  </Badge>;
}

function sourceLabelFor(entries: RevenueEntry[]): string {
  return entries[0]?.source === "VENDING" ? "Vending" : "Washers & Dryers";
}

function buildDisplayRows(entries: RevenueEntry[], changerLogs: ChangerLog[], deposits: Deposit[]): DisplayRow[] {
  const byCollection = new Map<string, RevenueEntry[]>();
  const singles: RevenueEntry[] = [];

  for (const entry of entries) {
    if (entry.collectionId) {
      const list = byCollection.get(entry.collectionId) ?? [];
      list.push(entry);
      byCollection.set(entry.collectionId, list);
    } else {
      singles.push(entry);
    }
  }

  const rows: DisplayRow[] = singles.map((entry) => ({ kind: "single", date: entry.date, entry }));

  for (const [collectionId, group] of byCollection) {
    const changer = changerLogs.find((c) => c.collectionId === collectionId) ?? null;
    const entryTotal = moneySum(group.filter(e => !reportPeriodFromId(e.id)).map(e => e.amount));
    rows.push({
      kind: "group",
      date: group[0].date,
      collectionId,
      total: entryTotal,
      sourceLabel: sourceLabelFor(group),
      collectedBy: group[0].collectedBy,
      entries: group,
      changerAmount: changer ? Number(changer.amount) : null,
    });
  }

  for (const deposit of deposits) rows.push({ kind: "deposit", date: deposit.postedDate ?? deposit.observedDate, deposit });
  return rows.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
}

/**
 * The generated notes from tools like quarter collection pack several facts
 * into one string (period, weight, a changer-cash aside, ...) -- useful for
 * an audit, distracting in a table row. Show just the first sentence; the
 * full text is still one click away via the entry's detail dialog.
 */
const MACHINE_TYPE_LABELS: Record<string, string> = { WASHER: "Washers", DRYER: "Dryers", VENDING: "Vending" };

function noteSummary(notes: string): { summary: string; truncated: boolean } {
  const sentenceEnd = notes.indexOf(". ");
  let summary = sentenceEnd === -1 ? notes : notes.slice(0, sentenceEnd + 1);
  const truncated = summary.length < notes.length;
  if (summary.length > 90) summary = `${summary.slice(0, 87)}…`;
  return { summary, truncated: truncated || summary.endsWith("…") };
}

export default function RevenuePage() {
  const { data: session } = useSession();
  const isOwner = (session?.user as { role?: string })?.role === "OWNER";

  const [receiptError, setReceiptError] = useState("");
  const [entries, setEntries] = useState<RevenueEntry[]>([]);
  const [changerLogs, setChangerLogs] = useState<ChangerLog[]>([]);
  const [machines, setMachines] = useState<Machine[]>([]);
  const [open, setOpen] = useState(false);
  const [noteDetail, setNoteDetail] = useState<RevenueEntry | null>(null);
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());
  const emptyForm = {
    date: businessDay(),
    amount: "",
    source: "COIN",
    machineId: "",
    machineType: "",
    notes: "",
    collectedBy: "",
  };
  const [form, setForm] = useState(emptyForm);
  // Set only while editing: the full original timestamp of the entry being
  // edited, so saving an edit to (say) "Collected By" on a quarter-collection
  // entry doesn't silently round its precise collection time down to
  // midnight -- the date input only offers a calendar day, so the original
  // time-of-day is reapplied to whatever day comes out of the form.
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingOriginalDate, setEditingOriginalDate] = useState<string | null>(null);
  // Bumped after anything that could change Cash on Hand (a collection, or
  // adding/editing/deleting an entry) -- CashOnHandCard has no other way to
  // know any of that happened, since none of it runs inside that component.
  const [cashRefreshToken, setCashRefreshToken] = useState(0);
  const refreshCash = () => setCashRefreshToken((t) => t + 1);

  // ── Export (CSV / PDF) ───────────────────────────────────────────────────
  const [exportOpen, setExportOpen] = useState(false);
  const [exportFrom, setExportFrom] = useState(businessDay().slice(0, 7) + "-01");
  const [exportTo, setExportTo] = useState(businessDay());
  const [exportBusy, setExportBusy] = useState<"csv" | "pdf" | null>(null);
  const [exportError, setExportError] = useState("");

  function setExportRange(from: Date | null, to: Date | null) {
    setExportFrom(from ? format(from, "yyyy-MM-dd") : "");
    setExportTo(to ? format(to, "yyyy-MM-dd") : "");
  }

  // A date-input value ("2026-11-18") has no timezone of its own -- handing
  // it to the server as-is would let the server parse it in ITS timezone
  // instead of whatever "the 18th" means where the browser actually is
  // (same reasoning as CollectQuartersDialog's toIso()). Resolving it to a
  // real instant here, in the browser that knows what "local" means, keeps
  // the exported range matching the calendar days actually picked.
  function localDayStartIso(dateStr: string): string {
    const [y, m, d] = dateStr.split("-").map(Number);
    return businessDayStart(dateStr).toISOString();
  }
  function localDayEndExclusiveIso(dateStr: string): string {
    const [y, m, d] = dateStr.split("-").map(Number);
    return businessDayStart(nextBusinessDay(dateStr)).toISOString();
  }

  async function runExport(kind: "csv" | "pdf") {
    setExportError("");
    setExportBusy(kind);
    try {
      const params = new URLSearchParams();
      if (exportFrom) {
        params.set("from", localDayStartIso(exportFrom));
        params.set("fromLabel", exportFrom);
      }
      if (exportTo) {
        params.set("to", localDayEndExclusiveIso(exportTo));
        params.set("toLabel", exportTo);
      }
      const res = await fetch(`/api/revenue/export?${params}`);
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setExportError(data.error ?? "Could not build the export.");
        return;
      }
      const data: RevenueExportData = await res.json();
      if (data.totals.entryCount === 0 && data.changerLogs.length === 0) {
        setExportError("Nothing to export in that date range.");
        return;
      }
      if (kind === "csv") buildRevenueCsv(data);
      else await buildRevenuePdf(data);
      setExportOpen(false);
    } finally {
      setExportBusy(null);
    }
  }

  function refreshEntries() {
    Promise.all([fetch("/api/revenue").then(r => r.json()), fetch("/api/revenue/service-receipts").then(r => { if (!r.ok) throw new Error("Could not load service receipts"); return r.json(); })]).then(([rows, services]) => setEntries([...rows, ...services])).catch(() => setReceiptError("Could not load all revenue. Please refresh."));
    fetch("/api/cash/changer-log").then((r) => r.json()).then((d) => Array.isArray(d) && setChangerLogs(d));
  }

  useEffect(() => {
    refreshEntries();
    fetch("/api/equipment").then((r) => r.json()).then(setMachines);
  }, []);

  const [ledger, setLedger] = useState<Ledger | null>(null);
  const [selected, setSelected] = useState<Deposit | null>(null);
  const deposits = ledger?.deposits ?? [];
  const posted = deposits.filter(d => d.postedDate);
  const cardAllocations = new Map(allocateCardReceipts(entries, posted.map(d => ({ id: d.id, date: d.postedDate!, amount: d.amount }))).map(a => [a.id, a]));
  const receipts = entries.filter(e => !reportPeriodFromId(e.id));
  const count = receipts.length + posted.length;
  const total = moneySum([ledger?.postedTotal ?? 0, ...receipts.map(e => e.amount)]);
  const displayRows = buildDisplayRows(entries, changerLogs, deposits);

  const days = new Map<string, { rows: DisplayRow[]; cents: number }>();
  for (const row of displayRows) {
    const day = businessDay(row.date);
    const bucket = days.get(day) ?? { rows: [], cents: 0 };
    bucket.rows.push(row);
    if (row.kind === "deposit") {
      if (row.deposit.postedDate) bucket.cents += Math.round(row.deposit.amount * 100);
    } else {
      const items = row.kind === "group" ? row.entries : [row.entry];
      for (const item of items) {
        if (!reportPeriodFromId(item.id)) bucket.cents += Math.round(Number(item.amount) * 100);
      }
    }
    days.set(day, bucket);
  }

  function toggleGroup(collectionId: string) {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(collectionId)) next.delete(collectionId);
      else next.add(collectionId);
      return next;
    });
  }

  const chartData = (() => {
    const now = new Date(businessDay() + "T12:00:00");
    const days = eachDayOfInterval({ start: startOfMonth(now), end: endOfMonth(now) });
    return days.map((day) => {
      const key = format(day, "yyyy-MM-dd");
      const dayTotal = receipts
        .filter((e) => businessDay(e.date) === key)
        .reduce((s, e) => s + Number(e.amount), 0);
      return { day: format(day, "d"), amount: dayTotal + posted.filter(d => d.postedDate?.slice(0, 10) === key).reduce((sum, d) => sum + d.amount, 0) };
    });
  })();

  function openAdd() {
    setEditingId(null);
    setEditingOriginalDate(null);
    setForm(emptyForm);
    setOpen(true);
  }

  function openEdit(entry: RevenueEntry) {
    setEditingId(entry.id);
    setEditingOriginalDate(entry.date);
    setForm({
      date: format(new Date(entry.date), "yyyy-MM-dd"),
      amount: entry.amount,
      source: entry.source,
      machineId: entry.machine?.id ?? "",
      machineType: entry.machineType ?? "",
      notes: entry.notes ?? "",
      collectedBy: entry.collectedBy ?? "",
    });
    setOpen(true);
  }

  // Combines the form's chosen calendar day with the original entry's own
  // time-of-day (in the browser's local time, same as the date input means
  // it) -- so editing a field that isn't the date never moves the instant.
  function withPreservedTime(dateOnly: string, originalIso: string): string {
    const original = new Date(originalIso);
    // If the calendar date wasn't touched, hand back the original instant
    // untouched rather than reconstructing it. setFullYear sets the local
    // Y-M-D while keeping the local H:M:S, but during a DST fall-back the
    // 1-2am hour happens twice; asked to rebuild an unambiguous instant
    // that fell in the second occurrence, it silently resolves to the
    // first instead, moving the timestamp an hour early even though
    // nothing about the date actually changed.
    if (format(original, "yyyy-MM-dd") === dateOnly) return originalIso;
    const [y, m, d] = dateOnly.split("-").map(Number);
    const combined = new Date(original);
    combined.setFullYear(y, m - 1, d);
    return combined.toISOString();
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    const date = editingId && editingOriginalDate ? withPreservedTime(form.date, editingOriginalDate) : form.date;
    const res = await fetch(editingId ? `/api/revenue/${editingId}` : "/api/revenue", {
      method: editingId ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...form, date }),
    });
    if (res.ok) {
      const entry = await res.json();
      setEntries((prev) =>
        editingId ? prev.map((x) => (x.id === entry.id ? entry : x)) : [entry, ...prev]
      );
      setOpen(false);
      setEditingId(null);
      setEditingOriginalDate(null);
      setForm(emptyForm);
      refreshCash();
    }
  }

  async function handleDelete(id: string) {
    if (!confirm("Delete this entry?")) return;
    await fetch(`/api/revenue/${id}`, { method: "DELETE" });
    setEntries((prev) => prev.filter((e) => e.id !== id));
    refreshCash();
  }

  // `indented` is true for a row shown inside an expanded collection group,
  // so its own date/notes line reads as "part of that pull" rather than a
  // second, unrelated entry on the same day.
  function renderEntryRow(e: RevenueEntry, indented = false) {
    const note = e.notes ? noteSummary(e.notes) : null;
    return (
      <tr key={e.id} className={`border-b border-gray-50 hover:bg-gray-50 ${indented ? "bg-gray-50/60" : ""}`}>
        <td className={`px-6 py-3 ${indented ? "pl-12 text-gray-400" : ""}`}>{e.machine?.name ?? e.machineType ?? "Entry"}</td>
        <td className={`px-6 py-3 font-semibold ${indented ? "text-gray-500" : "text-green-600"}`}>
          {formatCurrency(e.amount)}
        </td>
        <td className="px-6 py-3"><SourceBadge label={reportPeriodFromId(e.id) ? "Machine starts · reference" : e.source} /></td>
        <td className="px-6 py-3 text-gray-500">
          {e.machine?.name ?? (e.machineType ? MACHINE_TYPE_LABELS[e.machineType] ?? e.machineType : "—")}
        </td>
        <td className="px-6 py-3 text-gray-500">{e.collectedBy ?? "—"}</td>
        <td className="px-6 py-3 text-gray-400">
          {note ? (
            <button
              type="button"
              onClick={() => setNoteDetail(e)}
              aria-label={`View full note for ${formatDate(e.date)} ${e.machine?.name ?? (e.machineType ? MACHINE_TYPE_LABELS[e.machineType] ?? e.machineType : e.source)} entry`}
              className="block w-40 sm:w-64 truncate text-left hover:text-gray-700 hover:underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500"
            >
              {note.summary}
            </button>
          ) : (
            "—"
          )}
        </td>
        <td className="px-6 py-3">
          {e.id.startsWith("service-") ? <a href="/dashboard/wdf" className="text-blue-700">View invoice</a> : <div className="flex items-center">
            <Button variant="ghost" size="icon" onClick={() => openEdit(e)}>
              <Pencil className="h-4 w-4 text-gray-400" />
            </Button>
            <Button variant="ghost" size="icon" onClick={() => handleDelete(e.id)}>
              <Trash2 className="h-4 w-4 text-red-400" />
            </Button>
          </div>}
        </td>
      </tr>
    );
  }

  return (
    <div>
      <Header title="Revenue" description="Track coin vault collections and card payments">
        <div className="flex items-center gap-2">
          {isOwner && <DailyReportDialog onSaved={refreshEntries} reportIds={entries.map((entry) => entry.id)} />}
          {isOwner && (
            <CollectQuartersDialog
              onSaved={() => {
                refreshEntries();
                refreshCash();
              }}
            />
          )}
          <Dialog open={exportOpen} onOpenChange={(o) => { setExportOpen(o); if (!o) setExportError(""); }}>
            <Button variant="outline" onClick={() => setExportOpen(true)}>
              <Download className="h-4 w-4 mr-2" />
              Export
            </Button>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Export Revenue</DialogTitle>
              </DialogHeader>
              <div className="space-y-4">
                <div className="flex flex-wrap gap-2">
                  <Button type="button" variant="outline" size="sm" onClick={() => setExportRange(startOfMonth(new Date()), new Date())}>
                    This month
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setExportRange(startOfMonth(subMonths(new Date(), 1)), endOfMonth(subMonths(new Date(), 1)))}
                  >
                    Last month
                  </Button>
                  <Button type="button" variant="outline" size="sm" onClick={() => setExportRange(startOfYear(new Date()), new Date())}>
                    This year
                  </Button>
                  <Button type="button" variant="outline" size="sm" onClick={() => setExportRange(null, null)}>
                    All time
                  </Button>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label>From</Label>
                    <Input type="date" value={exportFrom} onChange={(e) => setExportFrom(e.target.value)} />
                  </div>
                  <div className="space-y-1.5">
                    <Label>To</Label>
                    <Input type="date" value={exportTo} onChange={(e) => setExportTo(e.target.value)} />
                  </div>
                </div>
                <p className="text-xs text-gray-400">
                  Leave both blank for the complete all-time record. Coin changer cash is included
                  as its own section — it&rsquo;s cash on hand, not revenue, so it&rsquo;s never mixed into the totals above it.
                </p>
                {exportError && <p className="text-sm text-red-600">{exportError}</p>}
                <div className="grid grid-cols-2 gap-3">
                  <Button type="button" variant="outline" disabled={exportBusy !== null} onClick={() => runExport("csv")}>
                    {exportBusy === "csv" ? "Building…" : "Download CSV"}
                  </Button>
                  <Button type="button" disabled={exportBusy !== null} onClick={() => runExport("pdf")}>
                    {exportBusy === "pdf" ? "Building…" : "Download PDF"}
                  </Button>
                </div>
              </div>
            </DialogContent>
          </Dialog>
          <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) { setEditingId(null); setEditingOriginalDate(null); setForm(emptyForm); } }}>
          <Button onClick={openAdd}>
            <Plus className="h-4 w-4 mr-2" />
            Add Entry
          </Button>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{editingId ? "Edit Revenue Entry" : "Add Revenue Entry"}</DialogTitle>
            </DialogHeader>
            <form onSubmit={handleSave} className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label>Date</Label>
                  <Input type="date" value={form.date} onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))} required />
                </div>
                <div className="space-y-1.5">
                  <Label>Amount ($)</Label>
                  <Input type="number" step="0.01" min="0" value={form.amount} onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value }))} required />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label>Source</Label>
                <Select value={form.source} onValueChange={(v) => setForm((f) => ({ ...f, source: v }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="COIN">Coin</SelectItem>
                    <SelectItem value="CARD">Card / Huebsch Pay</SelectItem>
                    <SelectItem value="VENDING">Vending</SelectItem>
                    <SelectItem value="OTHER">Other</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Collected From</Label>
                <Select
                  value={form.machineId || (form.machineType ? `type:${form.machineType}` : "__none__")}
                  onValueChange={(v) =>
                    setForm((f) => ({
                      ...f,
                      machineId: v.startsWith("type:") || v === "__none__" ? "" : v,
                      machineType: v.startsWith("type:") ? v.slice(5) : "",
                    }))
                  }
                >
                  <SelectTrigger><SelectValue placeholder="Not specified" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="type:WASHER">All washers</SelectItem>
                    <SelectItem value="type:DRYER">All dryers</SelectItem>
                    <SelectItem value="__none__">Not specified</SelectItem>
                    {machines.map((m) => (
                      <SelectItem key={m.id} value={m.id}>{m.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-gray-400">
                  Counting a coin pull? Log washers and dryers separately — turns
                  per day can only count what it can tell apart.
                </p>
              </div>
              <div className="space-y-1.5">
                <Label>Collected By</Label>
                <Input value={form.collectedBy} onChange={(e) => setForm((f) => ({ ...f, collectedBy: e.target.value }))} placeholder="Name" />
              </div>
              <div className="space-y-1.5">
                <Label>Notes</Label>
                <Input value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} />
              </div>
              <Button type="submit" className="w-full">{editingId ? "Save Changes" : "Save Entry"}</Button>
            </form>
          </DialogContent>
          </Dialog>
        </div>
      </Header>

      <PageTabs tabs={[
        { label: "Revenue", href: "/dashboard/revenue" },
        { label: "Expenses", href: "/dashboard/expenses" },
        { label: "Utilities", href: "/dashboard/utilities" },
        { label: "Reports", href: "/dashboard/reports" },
        { label: "Sales Tax", href: "/dashboard/sales-tax" },
      ]} />

      <div className="p-6 space-y-6">
        {receiptError && <p role="alert" className="text-red-600">{receiptError}</p>}
        <div className="grid grid-cols-3 gap-4">
          <Card>
            <CardContent className="p-5">
              <p className="text-sm text-gray-500">Total (all time)</p>
              <p className="text-2xl font-bold text-green-600 mt-1">{formatCurrency(total)}</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-5">
              <p className="text-sm text-gray-500">Revenue entries</p>
              <p className="text-2xl font-bold mt-1">{count}</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-5">
              <p className="text-sm text-gray-500">Average per entry</p>
              <p className="text-2xl font-bold mt-1">{count ? formatCurrency(total / count) : "—"}</p>
            </CardContent>
          </Card>
        </div>

        <CashOnHandCard isOwner={isOwner} refreshToken={cashRefreshToken} />
        <CardDepositsCard ledger={ledger} onLoad={setLedger} selected={selected} clearSelection={() => setSelected(null)} isOwner={isOwner} coinTotal={entries.filter(e => e.source === "COIN").reduce((s, e) => s + Number(e.amount), 0)} />

        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <DollarSign className="h-4 w-4 text-green-600" />
              This Month — Daily Revenue
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ResponsiveContainer width="100%" height={200}>
              <BarChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                <XAxis dataKey="day" tick={{ fontSize: 12 }} />
                <YAxis tick={{ fontSize: 12 }} tickFormatter={(v) => `$${v}`} />
                <Tooltip formatter={(v: number) => formatCurrency(v)} />
                <Bar dataKey="amount" fill="#16a34a" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">All Entries</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {displayRows.length === 0 ? (
              <p className="text-sm text-gray-400 py-8 text-center">No revenue entries yet.</p>
            ) : (
              <div className="overflow-x-auto">
              <table className="w-full text-sm whitespace-nowrap">
                <thead>
                  <tr className="border-b border-gray-100 text-gray-500 text-xs">
                    <th className="text-left px-6 py-3">Date</th>
                    <th className="text-left px-6 py-3">Amount</th>
                    <th className="text-left px-6 py-3">Source</th>
                    <th className="text-left px-6 py-3">Machine</th>
                    <th className="text-left px-6 py-3">Collected By</th>
                    <th className="text-left px-6 py-3">Notes</th>
                    <th className="px-6 py-3" />
                  </tr>
                </thead>
                <tbody>
                  {Array.from(days, ([day, bucket]) => {
                    const key = "day-" + day;
                    const open = expandedGroups.has(key);
                    const label = new Date(day + "T12:00:00Z").toLocaleDateString("en-US", { timeZone: businessZone, dateStyle: "medium" });
                    return <Fragment key={key}>
                      <tr className="border-b">
                        <td className="px-4 py-3"><button type="button" className="inline-flex items-center gap-2" aria-expanded={open} onClick={() => toggleGroup(key)}>
                          {open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}{label}
                        </button></td>
                        <td className="px-6 py-3 font-semibold text-green-600">{formatCurrency(bucket.cents / 100)}</td>
                        <td colSpan={5} className="px-6 py-3 text-gray-500">{bucket.rows.length} {bucket.rows.length === 1 ? "entry" : "entries"}</td>
                      </tr>
                      {open && bucket.rows.map((row) => {
                    if (row.kind === "deposit") {
                      const d = row.deposit;
                      const allocation = cardAllocations.get(d.id);
                      return <tr key={`deposit-${d.id}`} className="border-b">
                        <td className="px-6 py-3 whitespace-nowrap">Deposit</td>
                        <td className="px-6 py-3 font-semibold text-green-600">{formatCurrency(d.amount)}</td>
                        <td className="px-6 py-3 whitespace-nowrap"><SourceBadge label="FasCard" /><span className="ml-2 text-xs text-gray-500">{d.postedDate ? "Posted" : "Pending"}</span></td>
                        <td className="px-6 py-3 text-xs text-gray-500">{allocation ? allocation.unallocated ? "Unallocated (no coin mix)" : <><div>Washer est. {formatCurrency(allocation.washer)}</div><div>Dryer est. {formatCurrency(allocation.dryer)}</div></> : "—"}</td><td className="px-6 py-3">—</td>
                        <td className="px-6 py-3">{[d.reference, d.notes].filter(Boolean).join(" · ")}</td>
                        <td>{isOwner && !d.postedDate && <Button variant="outline" size="sm" onClick={() => setSelected({ ...d })}>Mark posted</Button>}</td>
                      </tr>;
                    }
                    if (row.kind === "single") {
                      return renderEntryRow(row.entry);
                    }

                    const expanded = expandedGroups.has(row.collectionId);
                    return (
                      <Fragment key={row.collectionId}>
                        <tr
                          className="border-b border-gray-50 hover:bg-gray-50 cursor-pointer"
                          onClick={() => toggleGroup(row.collectionId)}
                        >
                          <td className="px-6 py-3">
                            <span className="inline-flex items-center gap-1.5">
                              {expanded ? (
                                <ChevronDown className="h-3.5 w-3.5 text-gray-400" />
                              ) : (
                                <ChevronRight className="h-3.5 w-3.5 text-gray-400" />
                              )}
                              Collection
                            </span>
                          </td>
                          <td className="px-6 py-3 font-semibold text-green-600">{formatCurrency(row.total)}</td>
                          <td className="px-6 py-3">
                            <SourceBadge label={row.sourceLabel === "Vending" ? "Vending" : "Collection"} />
                          </td>
                          <td className="px-6 py-3 text-gray-500">{row.sourceLabel}</td>
                          <td className="px-6 py-3 text-gray-500">{row.collectedBy ?? "—"}</td>
                          <td className="px-6 py-3 text-gray-400">
                            {row.entries.length} machine{row.entries.length === 1 ? "" : "s"}
                            {row.changerAmount != null && " · coin changer"}
                          </td>
                          <td className="px-6 py-3" />
                        </tr>
                        {expanded && row.entries.map((e) => renderEntryRow(e, true))}
                        {expanded && row.changerAmount != null && (
                          <tr key={`${row.collectionId}-changer`} className="border-b border-gray-50 bg-gray-50/60">
                            <td className="px-6 py-2 pl-12 text-gray-400 text-xs">Changer</td>
                            <td className="px-6 py-2 text-gray-500 text-xs">{formatCurrency(row.changerAmount)}</td>
                            <td className="px-6 py-2" colSpan={2}>
                              <span className="text-gray-400 text-xs">
                                Coin changer cash — not revenue, added to Cash on Hand
                              </span>
                            </td>
                            <td className="px-6 py-2" />
                            <td className="px-6 py-2" />
                            <td className="px-6 py-2" />
                          </tr>
                        )}
                      </Fragment>
                    );
                      })}
                    </Fragment>;
                  })}
                </tbody>
              </table>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <Dialog open={!!noteDetail} onOpenChange={(v) => !v && setNoteDetail(null)}>
        <DialogContent className="max-h-[85vh] flex flex-col">
          <DialogHeader className="flex-shrink-0">
            <DialogTitle>Entry Details</DialogTitle>
          </DialogHeader>
          {noteDetail && (
            <div className="overflow-y-auto flex-1 space-y-2 text-sm pr-1">
              <div className="flex justify-between">
                <span className="text-gray-500">Date</span>
                <span>{formatDate(noteDetail.date)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-500">Amount</span>
                <span className="font-semibold text-green-600">{formatCurrency(noteDetail.amount)}</span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-gray-500">Source</span>
                <SourceBadge label={noteDetail.source} />
              </div>
              <div className="flex justify-between">
                <span className="text-gray-500">Machine</span>
                <span>
                  {noteDetail.machine?.name ??
                    (noteDetail.machineType ? MACHINE_TYPE_LABELS[noteDetail.machineType] ?? noteDetail.machineType : "—")}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-500">Collected By</span>
                <span>{noteDetail.collectedBy ?? "—"}</span>
              </div>
              <div className="pt-2 border-t border-gray-100">
                <p className="text-gray-500 mb-1">Notes</p>
                <p className="whitespace-pre-wrap break-words text-gray-700">{noteDetail.notes}</p>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
