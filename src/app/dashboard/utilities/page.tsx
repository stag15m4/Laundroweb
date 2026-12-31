"use client";

import { useEffect, useState } from "react";
import { Header } from "@/components/layout/Header";
import { PageTabs } from "@/components/layout/PageTabs";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { formatCurrency } from "@/lib/utils";
import { UTILITY_UNITS } from "@/lib/utility-units";
import { UtilityAnalytics } from "@/components/utilities/UtilityAnalytics";
import { invoiceDay, utilityReportingDate } from "@/lib/invoice-dates";
import { useSession } from "next-auth/react";
import { Plus, Zap, Droplets, Flame, Trash2, Pencil } from "lucide-react";
import { format, addMonths } from "date-fns";
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } from "recharts";

type UtilityBill = {
  id: string;
  type: string;
  billingPeriodStart: string;
  billingPeriodEnd: string;
  dueDate: string | null;
  usageAmount: string;
  usageUnit: string;
  cost: string;
  provider: string | null;
  accountNumber: string | null;
  notes: string | null;
};

const typeIcons: Record<string, React.ElementType> = {
  ELECTRIC: Zap,
  WATER: Droplets,
  GAS: Flame,
  SEWER: Droplets,
};

const typeColors: Record<string, string> = {
  ELECTRIC: "text-yellow-600",
  WATER: "text-blue-500",
  GAS: "text-orange-500",
  SEWER: "text-gray-500",
};

const emptyForm = {
  type: "ELECTRIC", billingPeriodStart: "", billingPeriodEnd: "",
  dueDate: "", usageAmount: "", usageUnit: "kWh", cost: "",
  provider: "", accountNumber: "", notes: "",
};

/**
 * Prisma returns timestamps, but <input type="date"> wants a bare yyyy-MM-dd.
 * Slicing the ISO string keeps the calendar date the bill was saved with;
 * constructing a Date from the full timestamp and re-formatting it would shift
 * the day for anyone west of UTC.
 */
function toDateInput(iso: string | null): string {
  return iso ? invoiceDay(iso) : "";
}
function formatBillDate(value: string) { return format(new Date(invoiceDay(value) + "T12:00:00"), "MMM d, yyyy"); }

/** Same calendar date, n months later. Noon sidesteps DST edges. */
function shiftMonths(dateInput: string, months: number): string {
  if (!dateInput) return "";
  return format(addMonths(new Date(`${dateInput}T12:00:00`), months), "yyyy-MM-dd");
}

/**
 * Builds the form for a new bill of `type` by carrying forward the last one.
 *
 * Provider, account number and usage unit do not change between bills, and the
 * billing period advances exactly one month, so all of that is filled in from
 * the previous bill. What genuinely differs every month — usage and cost — is
 * left blank. The last bill is the source of truth rather than a separate
 * settings record, so correcting a bill also corrects what the next one
 * inherits.
 */
function carryForward(type: string, bills: UtilityBill[]) {
  const previous = bills
    .filter((b) => b.type === type)
    .sort(
      (a, b) =>
        new Date(b.billingPeriodEnd).getTime() - new Date(a.billingPeriodEnd).getTime()
    )[0];

  if (!previous) {
    return { ...emptyForm, type, usageUnit: UTILITY_UNITS[type]?.[0] ?? "kWh" };
  }

  return {
    ...emptyForm,
    type,
    provider: previous.provider ?? "",
    accountNumber: previous.accountNumber ?? "",
    usageUnit: previous.usageUnit,
    billingPeriodStart: shiftMonths(toDateInput(previous.billingPeriodStart), 1),
    billingPeriodEnd: shiftMonths(toDateInput(previous.billingPeriodEnd), 1),
    dueDate: shiftMonths(toDateInput(previous.dueDate), 1),
  };
}

export default function UtilitiesPage() {
  const { data: session } = useSession();
  const isOwner = (session?.user as { role?: string } | undefined)?.role === "OWNER";
  const [bills, setBills] = useState<UtilityBill[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [editing, setEditing] = useState<UtilityBill | null>(null);
  const [saving, setSaving] = useState(false);

  // True when the open Add dialog inherited details from a previous bill, so
  // the form can say where those values came from.
  const carriedFrom =
    !editing && form.provider ? bills.find((b) => b.type === form.type) ?? null : null;

  function openAdd() {
    setEditing(null);
    setForm(carryForward(emptyForm.type, bills));
    setOpen(true);
  }

  function openEdit(bill: UtilityBill) {
    setEditing(bill);
    setForm({
      type: bill.type,
      billingPeriodStart: toDateInput(bill.billingPeriodStart),
      billingPeriodEnd: toDateInput(bill.billingPeriodEnd),
      dueDate: toDateInput(bill.dueDate),
      usageAmount: String(bill.usageAmount),
      usageUnit: bill.usageUnit,
      cost: String(bill.cost),
      provider: bill.provider ?? "",
      accountNumber: bill.accountNumber ?? "",
      notes: bill.notes ?? "",
    });
    setOpen(true);
  }

  useEffect(() => {
    fetch("/api/utilities").then(async r => { if (!r.ok) throw new Error("Could not load utility bills."); return r.json(); }).then(data => { setBills(data); setLoaded(true); }).catch(() => setLoadError("Could not load utility bills. Refresh to retry."));
  }, []);

  const chartData = (() => {
    // Keyed by yyyy-MM so months sort chronologically. Bills arrive
    // newest-first, so grouping in arrival order previously drew the chart
    // backwards, and slicing the tail of that order kept the twelve OLDEST
    // months instead of the most recent twelve.
    const byMonth: Record<string, Record<string, number>> = {};
    for (const b of bills) {
      const key = invoiceDay(utilityReportingDate(b)).slice(0, 7);
      if (!byMonth[key]) byMonth[key] = {};
      byMonth[key][b.type] = (byMonth[key][b.type] ?? 0) + Number(b.cost);
    }
    return Object.keys(byMonth)
      .sort()
      .slice(-12)
      .map((key) => ({
        month: format(new Date(`${key}-01T12:00:00`), "MMM yy"),
        ...byMonth[key],
      }));
  })();

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch(
        editing ? `/api/utilities/${editing.id}` : "/api/utilities",
        {
          method: editing ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(form),
        }
      );
      if (!res.ok) return;
      const bill = await res.json();
      setBills((prev) =>
        editing ? prev.map((b) => (b.id === bill.id ? bill : b)) : [bill, ...prev]
      );
      setOpen(false);
      setEditing(null);
      setForm(emptyForm);
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(id: string) {
    if (!confirm("Delete this bill?")) return;
    await fetch(`/api/utilities/${id}`, { method: "DELETE" });
    setBills((prev) => prev.filter((b) => b.id !== id));
  }

  return (
    <div>
      <Header title="Utilities" description="Consumption, efficiency, leak screening and utility bills">
        {isOwner && <Button onClick={openAdd}>
          <Plus className="h-4 w-4 mr-2" />
          Add Bill
        </Button>}
      </Header>

      <PageTabs tabs={[
        { label: "Revenue", href: "/dashboard/revenue" },
        { label: "Expenses", href: "/dashboard/expenses" },
        { label: "Utilities", href: "/dashboard/utilities" },
        { label: "Reports", href: "/dashboard/reports" },
        { label: "Sales Tax", href: "/dashboard/sales-tax" },
      ]} />

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{editing ? "Edit Utility Bill" : "Add Utility Bill"}</DialogTitle>
          </DialogHeader>
          {carriedFrom && (
            <p className="text-xs text-gray-500 bg-blue-50 border border-blue-100 rounded-md px-3 py-2">
              Provider, account number and billing period carried over from your
              last {form.type.toLowerCase()} bill and advanced one month. Just
              fill in usage and cost — change anything that is different.
            </p>
          )}
          <form onSubmit={handleSubmit} className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label>Utility Type</Label>
              <Select
                value={form.type}
                onValueChange={(v) =>
                  setForm((f) =>
                    editing
                      ? { ...f, type: v, usageUnit: UTILITY_UNITS[v]?.[0] ?? f.usageUnit }
                      : { ...carryForward(v, bills), notes: f.notes }
                  )
                }
              >
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="ELECTRIC">Electric</SelectItem>
                  <SelectItem value="WATER">Water</SelectItem>
                  <SelectItem value="GAS">Gas</SelectItem>
                  <SelectItem value="SEWER">Sewer</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Provider</Label>
              <Input value={form.provider} onChange={(e) => setForm((f) => ({ ...f, provider: e.target.value }))} />
            </div>
            <div className="space-y-1.5">
              <Label>Billing Period Start</Label>
              <Input type="date" value={form.billingPeriodStart} onChange={(e) => setForm((f) => ({ ...f, billingPeriodStart: e.target.value }))} required />
            </div>
            <div className="space-y-1.5">
              <Label>Billing Period End</Label>
              <Input type="date" value={form.billingPeriodEnd} onChange={(e) => setForm((f) => ({ ...f, billingPeriodEnd: e.target.value }))} required />
            </div>
            <div className="space-y-1.5">
              <Label>Usage Amount</Label>
              <Input type="number" step="0.001" value={form.usageAmount} onChange={(e) => setForm((f) => ({ ...f, usageAmount: e.target.value }))} required />
            </div>
            <div className="space-y-1.5">
              <Label>Usage Unit</Label>
              <Select value={form.usageUnit} onValueChange={(v) => setForm((f) => ({ ...f, usageUnit: v }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {(UTILITY_UNITS[form.type] ?? ["kWh"]).map((u) => (
                    <SelectItem key={u} value={u}>{u}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Total Cost ($)</Label>
              <Input type="number" step="0.01" value={form.cost} onChange={(e) => setForm((f) => ({ ...f, cost: e.target.value }))} required />
            </div>
            <div className="space-y-1.5">
              <Label>Due Date</Label>
              <Input type="date" value={form.dueDate} onChange={(e) => setForm((f) => ({ ...f, dueDate: e.target.value }))} />
            </div>
            <div className="space-y-1.5">
              <Label>Account Number</Label>
              <Input value={form.accountNumber} onChange={(e) => setForm((f) => ({ ...f, accountNumber: e.target.value }))} />
            </div>
            <div className="space-y-1.5">
              <Label>Notes</Label>
              <Input value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} />
            </div>
            <div className="col-span-2">
              <Button type="submit" className="w-full" disabled={saving}>
                {saving ? "Saving…" : editing ? "Save Changes" : "Save Bill"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <div className="p-6 space-y-6">
        {loadError && <p role="alert" className="text-sm text-red-700">{loadError}</p>}
        {!loaded && !loadError && <p className="text-sm text-gray-500">Loading utility bills…</p>}
        {loaded && isOwner && <UtilityAnalytics bills={bills} />}

        {chartData.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Utility costs by due month</CardTitle>
            </CardHeader>
            <CardContent>
              <ResponsiveContainer width="100%" height={220}>
                <BarChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                  <XAxis dataKey="month" tick={{ fontSize: 12 }} />
                  <YAxis tick={{ fontSize: 12 }} tickFormatter={(v) => `$${v}`} />
                  <Tooltip formatter={(v: number) => formatCurrency(v)} />
                  <Legend />
                  <Bar dataKey="ELECTRIC" name="Electric" fill="#ca8a04" stackId="a" />
                  <Bar dataKey="WATER" name="Water" fill="#3b82f6" stackId="a" />
                  <Bar dataKey="GAS" name="Gas" fill="#f97316" stackId="a" />
                  <Bar dataKey="SEWER" name="Sewer" fill="#9ca3af" stackId="a" />
                </BarChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Bill History</CardTitle>
          </CardHeader>
          <CardContent className="p-0 overflow-x-auto">
            {bills.length === 0 ? (
              <p className="text-sm text-gray-400 py-8 text-center">No bills recorded yet.</p>
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-gray-100 text-gray-500 text-xs">
                    <th className="text-left px-6 py-3">Type</th>
                    <th className="text-left px-6 py-3">Period</th>
                    <th className="text-left px-6 py-3">Usage</th>
                    <th className="text-left px-6 py-3">Cost</th>
                    <th className="text-left px-6 py-3">Due</th>
                    <th className="text-left px-6 py-3">Provider</th>
                    <th className="px-6 py-3" />
                  </tr>
                </thead>
                <tbody>
                  {bills.map((b) => {
                    const Icon = typeIcons[b.type] ?? Zap;
                    return (
                      <tr key={b.id} className="border-b border-gray-50 hover:bg-gray-50">
                        <td className="px-6 py-3">
                          <span className="flex items-center gap-1.5">
                            <Icon className={`h-3.5 w-3.5 ${typeColors[b.type]}`} />
                            <Badge variant="secondary">{b.type}</Badge>
                          </span>
                        </td>
                        <td className="px-6 py-3 text-gray-500">
                          {formatBillDate(b.billingPeriodStart)} – {formatBillDate(b.billingPeriodEnd)}
                        </td>
                        <td className="px-6 py-3">
                          {Number(b.usageAmount).toLocaleString()} {b.usageUnit}
                        </td>
                        <td className="px-6 py-3 font-semibold">{formatCurrency(b.cost)}</td>
                        <td className="px-6 py-3 text-gray-500">{b.dueDate ? formatBillDate(b.dueDate) : "—"}</td>
                        <td className="px-6 py-3 text-gray-500">{b.provider ?? "—"}</td>
                        <td className="px-6 py-3">
                          {isOwner && <div className="flex items-center justify-end gap-1">
                            <Button variant="ghost" size="icon" onClick={() => openEdit(b)} title="Edit bill">
                              <Pencil className="h-4 w-4 text-gray-400" />
                            </Button>
                            <Button variant="ghost" size="icon" onClick={() => handleDelete(b.id)} title="Delete bill">
                              <Trash2 className="h-4 w-4 text-red-400" />
                            </Button>
                          </div>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
