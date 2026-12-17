"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { CallNote } from "@/components/phone/PhoneCallNotes";

type Candidate = { id: string; caller: string; customerName: string | null; createdAt: string; englishSummary: string | null; status: string };
type LinkedCall = Candidate & { recordingSid: string | null; transcript: string | null; duration: number | null; notes: CallNote[] };
type Association = { id: string; messageId: string; active: boolean; message: LinkedCall; events: { id: string; action: string; actorName: string; createdAt: string }[] };
type CallData = { links: Association[]; candidates: Candidate[]; selected: Candidate | null; more?: boolean };
const when = (value: string) => new Date(value).toLocaleString();
const callUrl = (id: string) => "/dashboard/phone?message=" + encodeURIComponent(id);
const historyUrl = (number: string) => "/dashboard/phone?history=" + encodeURIComponent(number);

export function RefundCallLinks({ refundId, owner, selectedCallId, linkedCount }: { refundId: string; owner: boolean; selectedCallId: string; linkedCount: number }) {
  const [data, setData] = useState<CallData | null>(null);
  const [search, setSearch] = useState("");
  const [activeSearch, setActiveSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const base = "/api/refund-requests/" + encodeURIComponent(refundId) + "/calls";

  async function load(term = activeSearch) {
    setBusy(true); setError("");
    try {
      const params = new URLSearchParams({ search: term, message: selectedCallId });
      const response = await fetch(base + "?" + params, { cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.message || "Could not load calls.");
      setData(body); setActiveSearch(term);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not load calls."); }
    finally { setBusy(false); }
  }
  async function change(call: Candidate, action: "link" | "unlink") {
    if (!window.confirm((action === "link" ? "Associate this call with this refund? " : "Remove the active association? The audit history will be retained. ") + call.caller + " · " + when(call.createdAt))) return;
    setBusy(true); setError("");
    try {
      const res = await fetch(base, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ messageId: call.id, action }) });
      const body = await res.json();
      if (!res.ok) throw new Error(body.message || "Could not update association.");
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : "Could not update association."); }
    finally { setBusy(false); }
  }
  const active = data?.links.filter(link => link.active) || [];
  const candidates = data?.candidates.filter(c => c.id !== data?.selected?.id) || [];
  const renderCandidate = (call: Candidate) => (
    <li key={call.id} className="rounded border p-2 text-sm space-y-1">
      <p className="font-medium">{call.customerName || "Unknown name"} · {call.caller}</p>
      <p className="text-xs text-gray-500">{when(call.createdAt)} · {call.status}</p>
      {call.englishSummary && <p className="text-gray-700">{call.englishSummary}</p>}
      <div className="flex gap-3 items-center flex-wrap">
        <a className="underline text-sm" href={callUrl(call.id)}>Open call</a>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => change(call, "link")}>Link this call</Button>
      </div>
    </li>
  );
  return <details className="rounded-lg border p-3 space-y-3 mt-3" open={open} onToggle={event => {
    const next = event.currentTarget.open;
    if (next !== open) { setOpen(next); if (next) void load(); }
  }}>
    <summary className="cursor-pointer text-sm font-medium">Phone calls &amp; history ({data ? active.length : linkedCount}){selectedCallId && owner ? " · Associate selected call" : ""}</summary>
    {open && <>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {busy && <p role="status" className="text-xs text-gray-500">Loading…</p>}
      {data && <>
        {active.length ? <ul className="space-y-3">{active.map(({ id, message, events }) => <li className="rounded border p-3 space-y-2" key={id}>
          <p className="font-medium text-sm">{message.customerName || "Unknown name"} · {message.caller}</p>
          <p className="text-xs text-gray-500">{when(message.createdAt)} · {message.status}{message.duration != null ? " · " + message.duration + " seconds" : ""}</p>
          {message.recordingSid && <audio className="w-full" controls preload="none" src={"/api/phone/messages/" + encodeURIComponent(message.id) + "/audio"} />}
          {message.englishSummary && <p className="text-sm"><strong>Summary:</strong> {message.englishSummary}</p>}
          {message.transcript && <details><summary className="cursor-pointer text-sm">Transcript</summary><p className="whitespace-pre-wrap text-sm">{message.transcript}</p></details>}
          <p className="text-sm font-medium">Action notes</p>
          {message.notes.length ? message.notes.map(note => <div key={note.id} className="rounded bg-gray-50 p-2">
            <p className="whitespace-pre-wrap break-words text-sm">{note.body}</p><p className="text-xs text-gray-500">{note.authorName} · {when(note.createdAt)}</p>
          </div>) : <p className="text-xs text-gray-500">No notes recorded.</p>}
          <p className="text-xs text-gray-500">{events.length > 0 && "Association last changed by " + events[events.length - 1].actorName + " · " + when(events[events.length - 1].createdAt)}</p>
          <div className="flex flex-wrap gap-3 items-center text-sm">
            <a className="underline" href={callUrl(message.id)}>Open call</a>
            {/^\+?[1-9]\d{6,14}$/.test(message.caller) && <a className="underline" href={historyUrl(message.caller)}>View caller history</a>}
            {owner && <Button size="sm" variant="ghost" disabled={busy} onClick={() => change(message, "unlink")}>Unlink</Button>}
          </div>
        </li>)}</ul> : <p className="text-sm text-gray-500">No associated calls.</p>}
        {data.links.length > 0 && <details className="text-sm"><summary className="cursor-pointer text-gray-600">Association audit history</summary>
          <ul className="space-y-1 mt-2">{data.links.flatMap(link => link.events.map(event => <li key={event.id}>{event.action === "LINKED" ? "Linked" : "Unlinked"} · {link.message.caller} ({when(link.message.createdAt)}) · {event.actorName} · {when(event.createdAt)}</li>))}</ul>
        </details>}
        {owner && <div className="space-y-2">
          {data.selected && !active.some(link => link.messageId === data.selected?.id) && <>
            <p className="text-sm font-semibold">Selected from Phone Inbox</p>
            <ul>{renderCandidate(data.selected)}</ul>
          </>}
          <form className="flex flex-wrap items-center gap-2" onSubmit={event => { event.preventDefault(); void load(search.trim()); }}>
            <Input className="max-w-xs" placeholder="Full name or phone number" aria-label="Search calls" maxLength={120} value={search} onChange={e => setSearch(e.target.value)} />
            <Button variant="outline" size="sm" disabled={busy} type="submit">Find calls</Button>
            {activeSearch && <Button size="sm" variant="ghost" type="button" onClick={() => { setSearch(""); void load(""); }}>Clear</Button>}
          </form>
          <p className="text-xs text-gray-500">{activeSearch ? "Search results" : "Suggested by submitted phone number or customer name"}. Confirm that the call concerns this refund before linking.</p>
          {candidates.length ? <ul className="space-y-2">{candidates.map(renderCandidate)}</ul> : <p className="text-xs text-gray-500">No other matching calls.</p>}
          {data.more && <p className="text-xs text-gray-500">Showing the 50 latest matches. Use Phone Inbox history to select an older call.</p>}
        </div>}
      </>}
    </>}
  </details>;
}
