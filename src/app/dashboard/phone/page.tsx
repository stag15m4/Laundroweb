"use client";
import { weekdays, legacyWeek, type OnCallDay } from "@/lib/phone/schedule";
import { useCallback, useEffect, useRef, useState } from "react";
import { PhoneEvidence } from "@/components/phone/PhoneEvidence";
import { OutboundDialer } from "@/components/phone/OutboundDialer";
import { PhoneCallNotes, type CallNote } from "@/components/phone/PhoneCallNotes";
import { useSession } from "next-auth/react";
import {
  Phone,
  AlertTriangle,
  Voicemail,
  Settings,
  CheckCircle2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

type Contact = { name: string; number: string };
type Config = {
  weeklySchedule?: OnCallDay[] | null;
  enabled: boolean;
  onCallHoursEnabled: boolean;
  onCallStart: string;
  onCallEnd: string;
  greeting: string;
  greetingAudioUrl: string | null;
  information: string;
  contacts: Contact[];
  retrySeconds: number;
  maxAttempts: number;
};
type Attempt = {
  id: string;
  sequence: number;
  contactName: string;
  status: string;
  error: string | null;
  createdAt: string;
};
type Message = {
  id: string;
  caller: string;
  customerName: string | null;
  notes: CallNote[];
  refundLinks?: { refund: { id: string; machineLabel: string; customerName: string; issueDate: string; amountRequested: string; status: string } }[];
  urgent: boolean;
  unread: boolean;
  triageLevel: string;
  triageReason: string | null;
  triageSource: string | null;
  englishSummary: string | null;
  transcriptLanguage: string | null;
  transcriptionError: string | null;
  status: string;
  recordingSid: string | null;
  evidence?: { preservedAt: string } | null;
  transcript: string | null;
  duration: number | null;
  createdAt: string;
  acknowledgedBy: string | null;
  acknowledgedAt: string | null;
  resolvedBy: string | null;
  resolvedAt: string | null;
  nextAttemptAt: string | null;
  attemptCount: number;
  escalationEnded: boolean;
  attempts: Attempt[];
};
async function api(url: string, options?: RequestInit) {
  const response = await fetch(url, { cache: "no-store", ...options });
  const body = await response.json();
  if (!response.ok)
    throw new Error(body.message || "The request failed. Please try again.");
  return body;
}
const date = (value: string) => new Date(value).toLocaleString();

export default function PhonePage() {
  const { data: session } = useSession();
  const owner =
    (session?.user as { role?: string } | undefined)?.role === "OWNER";
  const [dialTarget, setDialTarget] = useState<string | null>(null);
  const [tab, setTab] = useState<"inbox" | "settings">("inbox");
  const [filter, setFilter] = useState("active");
  const [searchText, setSearchText] = useState("");
  const [history, setHistory] = useState("");
  const [exactMessage, setExactMessage] = useState("");
  const requestVersion = useRef(0);
  const inboxUrl = "/api/phone/messages?" + new URLSearchParams({ filter, history, message: exactMessage });
  function showHistory(value: string) {
    setExactMessage("");
    if (value.trim() !== history || filter !== "all") {
      requestVersion.current++;
      setMessages([]);
      setCursor(null);
    }
    setSearchText(value);
    setHistory(value.trim());
    setFilter("all");
    setError("");
  }
  const [messages, setMessages] = useState<Message[]>([]);
  const [openUrgent, setOpenUrgent] = useState(0);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [config, setConfig] = useState<Config | null>(null);
  const [readiness, setReadiness] = useState({
    providerReady: false,
    multilingualReady: false,
    triageAiReady: false,
    workerEnabled: false,
    workerHealthy: false,
    number: null as string | null,
  });
  const [audioErrors, setAudioErrors] = useState<Record<string, boolean>>({});
  const loadInbox = useCallback(async () => {
    const version = ++requestVersion.current;
    try {
      const body = await api(inboxUrl);
      if (version !== requestVersion.current) return;
      setMessages(body.messages);
      setCursor(body.nextCursor);
      setOpenUrgent(body.openUrgent);
    } catch (e) {
      if (version === requestVersion.current) setError((e as Error).message);
    } finally {
      if (version === requestVersion.current) setLoading(false);
    }
  }, [inboxUrl]);
  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    const message = query.get("message") || "";
    const caller = query.get("history") || "";
    if (message) { setExactMessage(message); setFilter("all"); }
    else if (caller) { setHistory(caller); setSearchText(caller); setFilter("all"); }
  }, []);
  useEffect(() => {
    setLoading(true);
    void loadInbox();
  }, [loadInbox]);
  useEffect(() => {
    // Refresh automatically only while on the first page, so older messages
    // loaded by the operator do not disappear mid-review.
    const timer = setInterval(() => {
      if (messages.length <= 50 && tab === "inbox") void loadInbox();
    }, 15000);
    return () => clearInterval(timer);
  }, [loadInbox, messages.length, tab]);
  useEffect(() => {
    if (!owner) return;
    api("/api/phone/config")
      .then((body) => {
        setConfig(body.config);
        setReadiness(body);
      })
      .catch((e) => setError(e.message));
  }, [owner]);
  async function act(id: string, action: string) {
    setBusy(id);
    setError("");
    setNotice("");
    try {
      const body = await api(`/api/phone/messages/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      setNotice(body.message);
      window.dispatchEvent(new Event("phone-inbox-changed"));
      await loadInbox();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }
  async function save() {
    setBusy("settings");
    setError("");
    setNotice("");
    try {
      const body = await api("/api/phone/config", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(config),
      });
      setConfig(body.config);
      setNotice("Phone settings saved.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }
  async function more() {
    if (!cursor) return;
    const version = ++requestVersion.current;
    setBusy("more");
    try {
      const body = await api(
        `${inboxUrl}&cursor=${encodeURIComponent(cursor)}`,
      );
      if (version !== requestVersion.current) return;
      setMessages((previous) => [...previous, ...body.messages]);
      setCursor(body.nextCursor);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold">
            <Phone className="h-6 w-6" /> Phone inbox
          </h1>
          <p className="mt-1 text-sm text-gray-500">
            Customer messages and urgent facility alerts.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {owner && <Button variant="outline" onClick={() => setDialTarget("")}><Phone className="mr-2 h-4 w-4" />New call</Button>}
          <Button
            variant={tab === "inbox" ? "default" : "outline"}
            onClick={() => setTab("inbox")}
          >
            <Voicemail className="mr-2 h-4 w-4" />
            Inbox
          </Button>
          {owner && (
            <Button
              variant={tab === "settings" ? "default" : "outline"}
              onClick={() => setTab("settings")}
            >
              <Settings className="mr-2 h-4 w-4" />
              Setup
            </Button>
          )}
        </div>
      </div>
      {owner && <OutboundDialer destination={dialTarget} onClose={() => setDialTarget(null)} />}
      {error && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800"
        >
          {error}
        </div>
      )}
      {notice && (
        <div
          role="status"
          className="rounded-lg bg-green-50 p-3 text-sm text-green-800"
        >
          {notice}
        </div>
      )}
      {openUrgent > 0 && (
        <div className="flex gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-950">
          <AlertTriangle className="h-5 w-5 shrink-0" />
          <div>
            <strong>
              {openUrgent} urgent{" "}
              {openUrgent === 1 ? "message needs" : "messages need"}{" "}
              acknowledgment.
            </strong>
            <p className="text-sm">
              Acknowledging stops further alert calls. Mark resolved after the
              issue is handled.
            </p>
          </div>
        </div>
      )}
      {tab === "inbox" && (
        <>
          <form className="flex flex-wrap items-center gap-2" onSubmit={event => { event.preventDefault(); showHistory(searchText); }}>
            <Input className="max-w-sm" aria-label="Customer name or phone number" placeholder="Customer name or phone number" maxLength={120}
              value={searchText} onChange={event => setSearchText(event.target.value)} />
            <Button type="submit" variant="outline">Find history</Button>
            {history && <Button type="button" variant="ghost" onClick={() => showHistory("")}>Clear search</Button>}
          </form>
          {exactMessage && <Button variant="ghost" size="sm" onClick={() => { setExactMessage(""); setFilter("all"); }}>Show all messages</Button>}
          {history && <p className="text-sm text-gray-600">Caller history for {history}. Unnamed messages may belong to anyone using the same number.</p>}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-2">
              {[
                ["active", "Active"],
                ["urgent", "Urgent"],
                ["resolved", "Resolved"],
                ["all", "All messages"],
              ].map(([value, label]) => (
                <Button
                  key={value}
                  variant={filter === value ? "default" : "outline"}
                  onClick={() => { setExactMessage(""); setFilter(value); }}
                >
                  {label}
                </Button>
              ))}
            </div>
            <Button variant="ghost" onClick={loadInbox}>
              Refresh
            </Button>
          </div>
          {loading ? (
            <p className="py-8 text-gray-500">Loading messages…</p>
          ) : messages.length === 0 ? (
            <Card>
              <CardContent className="py-12 text-center">
                <Voicemail className="mx-auto mb-3 h-9 w-9 text-gray-400" />
                <p className="font-medium">No messages here.</p>
                <p className="mt-1 text-sm text-gray-500">
                  Calls will appear here once the phone line is connected.
                </p>
              </CardContent>
            </Card>
          ) : (
            messages.map((message) => history ? (
              <Card key={message.id}>
                <CardHeader className="pb-2">
                  <CardTitle className="text-base">{message.customerName || "Name not recorded"} · {message.caller}</CardTitle>
                  <p className="text-xs text-gray-500">{date(message.createdAt)}</p>
                  <a className="text-sm underline" href={"/dashboard/phone?message=" + encodeURIComponent(message.id)}>Open full call</a>
                </CardHeader>
                <CardContent>
                  {message.notes.length ? <ul className="space-y-2">{message.notes.map(note => (
                    <li key={note.id}>
                      <p className="whitespace-pre-wrap break-words">{note.body}</p>
                      <p className="text-xs text-gray-500">{note.authorName} · {date(note.createdAt)}</p>
                    </li>
                  ))}</ul> : <p className="text-sm text-gray-500">No notes recorded.</p>}
                  <div className="rounded-lg border p-3 space-y-2">
                    <p className="font-medium text-sm">Refund requests</p>
                    {message.refundLinks?.length ? <ul className="space-y-1">{message.refundLinks.map(({ refund }) => <li key={refund.id} className="text-sm">
                      <a className="underline" href={"/dashboard/refunds?refund=" + encodeURIComponent(refund.id)}>{refund.customerName} · Unit {refund.machineLabel} · ${Number(refund.amountRequested).toFixed(2)} · {refund.status}</a>
                    </li>)}</ul> : <p className="text-xs text-gray-500">No associated refund requests.</p>}
                    {owner && <a className="underline text-sm" href={"/dashboard/refunds?call=" + encodeURIComponent(message.id)}>Associate refund request</a>}
                  </div>
                  {owner && <PhoneEvidence id={message.id} recordingSid={message.recordingSid} preservedAt={message.evidence?.preservedAt} onPreserved={loadInbox} />}
                </CardContent>
              </Card>
            ) : (
              <Card
                key={message.id}
                className={
                  message.urgent && message.status === "OPEN"
                    ? "border-amber-300"
                    : ""
                }
              >
                <CardHeader className="pb-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      {message.customerName && <p className="mb-1 font-semibold text-gray-900">{message.customerName}</p>}
                      <CardTitle className="text-base">
                        {owner ? <span>{message.caller}</span> : /^\+\d+$/.test(message.caller) ? <a className="hover:underline" href={`tel:${message.caller}`}>{message.caller}</a> : message.caller}
                        {/^\+?[1-9]\d{6,14}$/.test(message.caller) && <Button size="sm" variant="outline" className="ml-3" onClick={() => showHistory(message.caller)}>View number history</Button>}
                        {owner && /^\+1[2-9]\d{9}$/.test(message.caller) && <Button size="sm" variant="outline" className="ml-3" onClick={() => setDialTarget(message.caller)}>Call customer</Button>}
                      </CardTitle>
                      <p className="mt-1 text-xs text-gray-500">
                        {date(message.createdAt)}
                        {message.duration != null
                          ? ` · ${message.duration} seconds`
                          : ""}
                      </p>
                    </div>
                    <div className="flex gap-2">
                      {message.unread && <span className="rounded-full bg-red-100 px-2 py-1 text-xs font-medium text-red-800">New</span>}
                      <span
                        className={`rounded-full px-2 py-1 text-xs font-medium ${message.urgent ? "bg-amber-100 text-amber-900" : "bg-blue-50 text-blue-800"}`}
                      >
                        {message.urgent ? "Urgent" : "General"}
                      </span>
                      <span className="rounded-full bg-gray-100 px-2 py-1 text-xs">
                        {message.status.toLowerCase()}
                      </span>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  {message.recordingSid ? (
                    <>
                      <audio
                        className="w-full"
                        controls
                        onPlay={() => { if (message.unread) void act(message.id, "read"); }}
                        preload="none"
                        src={`/api/phone/messages/${message.id}/audio`}
                        onError={() =>
                          setAudioErrors((previous) => ({
                            ...previous,
                            [message.id]: true,
                          }))
                        }
                      />
                      {audioErrors[message.id] && (
                        <p className="text-sm text-red-700">
                          The recording could not be loaded. Refresh and try
                          again.
                        </p>
                      )}
                    </>
                  ) : (
                    <p className="text-sm text-gray-500">
                      No recording available yet. The caller may have hung up
                      before leaving a message.
                    </p>
                  )}
                  <div className="rounded-lg bg-gray-50 p-3 text-sm">
                    <strong>{message.triageLevel === "PENDING" ? "Awaiting message analysis" : message.triageLevel.toLowerCase()}</strong>
                    {message.triageSource && <span className="text-xs text-gray-500"> · {message.triageSource.toLowerCase()}</span>}
                    {message.triageReason && <p className="mt-1">{message.triageReason}</p>}
                    {(message.triageLevel === "CRITICAL" || message.triageLevel === "REVIEW") && <p className="mt-1 font-medium">Alerts can ring outside on-call hours.</p>}
                  </div>
                  {message.englishSummary && <p className="rounded-lg bg-blue-50 p-3 text-sm"><strong>English summary:</strong> {message.englishSummary}</p>}
                  {message.transcriptLanguage && <p className="text-xs text-gray-500">Detected language: {message.transcriptLanguage}</p>}
                  {message.transcriptionError && <p className="text-sm text-amber-800">{message.transcriptionError} Listen to the recording.</p>}
                  {message.transcript ? (
                    <p className="whitespace-pre-wrap text-sm leading-relaxed">
                      {message.transcript}
                    </p>
                  ) : (
                    <p className="text-xs text-gray-500">
                      Transcript pending or unavailable. Listen to the recording
                      when available.
                    </p>
                  )}
                  {message.urgent && message.status === "OPEN" && (
                    <p
                      className={`rounded-lg p-3 text-sm ${message.escalationEnded ? "bg-red-50 text-red-800" : "bg-amber-50 text-amber-900"}`}
                    >
                      {message.escalationEnded
                        ? "Retry limit reached. This alert is still unacknowledged and needs attention."
                        : `Awaiting acknowledgment. ${message.attemptCount} alert call(s) attempted.${message.nextAttemptAt ? ` Next attempt due ${date(message.nextAttemptAt)} during on-call hours while the line is enabled.` : ""}`}
                    </p>
                  )}
                  {message.acknowledgedAt && (
                    <p className="text-xs text-gray-500">
                      Acknowledged by {message.acknowledgedBy} ·{" "}
                      {date(message.acknowledgedAt)}
                    </p>
                  )}
                  {message.resolvedAt && (
                    <p className="text-xs text-gray-500">
                      Resolved by {message.resolvedBy} ·{" "}
                      {date(message.resolvedAt)}
                    </p>
                  )}
                  {message.attempts.length > 0 && (
                    <details className="text-sm">
                      <summary className="cursor-pointer text-gray-600">
                        Alert call history ({message.attempts.length})
                      </summary>
                      <ul className="mt-2 space-y-2">
                        {message.attempts.map((attempt) => (
                          <li
                            key={attempt.id}
                            className="rounded bg-gray-50 p-2 text-xs"
                          >
                            #{attempt.sequence} · {attempt.contactName} ·{" "}
                            {date(attempt.createdAt)} ·{" "}
                            {attempt.status.toLowerCase().replaceAll("_", " ")}
                            {attempt.error && (
                              <span className="block text-red-700">
                                {attempt.error}
                              </span>
                            )}
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                  <PhoneCallNotes messageId={message.id} customerName={message.customerName} notes={message.notes} onSaved={loadInbox} />
                  <div className="rounded-lg border p-3 space-y-2">
                    <p className="font-medium text-sm">Refund requests</p>
                    {message.refundLinks?.length ? <ul className="space-y-1">{message.refundLinks.map(({ refund }) => <li key={refund.id} className="text-sm">
                      <a className="underline" href={"/dashboard/refunds?refund=" + encodeURIComponent(refund.id)}>{refund.customerName} · Unit {refund.machineLabel} · ${Number(refund.amountRequested).toFixed(2)} · {refund.status}</a>
                    </li>)}</ul> : <p className="text-xs text-gray-500">No associated refund requests.</p>}
                    {owner && <a className="underline text-sm" href={"/dashboard/refunds?call=" + encodeURIComponent(message.id)}>Associate refund request</a>}
                  </div>
                  {owner && <PhoneEvidence id={message.id} recordingSid={message.recordingSid} preservedAt={message.evidence?.preservedAt} onPreserved={loadInbox} />}
                  {message.unread && <Button variant="ghost" disabled={busy === message.id} onClick={() => act(message.id, "read")}>Mark read</Button>}
                  {message.status !== "RESOLVED" && (
                    <div className="flex flex-wrap gap-2">
                      {message.status === "OPEN" && message.urgent && (
                        <Button
                          disabled={busy === message.id}
                          onClick={() => act(message.id, "acknowledge")}
                        >
                          Acknowledge & stop calls
                        </Button>
                      )}
                      <Button
                        variant="outline"
                        disabled={busy === message.id}
                        onClick={() => act(message.id, "resolve")}
                      >
                        <CheckCircle2 className="mr-2 h-4 w-4" />
                        Mark resolved
                      </Button>
                    </div>
                  )}
                </CardContent>
              </Card>
            ))
          )}
          {cursor && (
            <Button variant="outline" disabled={busy === "more"} onClick={more}>
              Load older messages
            </Button>
          )}
        </>
      )}
      {tab === "settings" && owner && config && (
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Connect the phone line</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <p>
                Telephone provider:{" "}
                <strong>
                  {readiness.providerReady
                    ? "Configured"
                    : "Needs configuration"}
                </strong>{" "}
                · Escalation worker:{" "}
                <strong>
                  {readiness.workerHealthy
                    ? "Running"
                    : readiness.workerEnabled
                      ? "Enabled; waiting for heartbeat"
                      : "Needs configuration"}
                </strong>
              </p>
              <p>Message analysis: <strong>{readiness.triageAiReady ? "AI configured" : "AI needs configuration"}</strong> · Multilingual transcription: <strong>{readiness.multilingualReady ? "Configured; live language tests required" : "Needs OPENAI_API_KEY in Railway"}</strong></p>
              {!readiness.multilingualReady && <p className="rounded-lg bg-amber-50 p-3 text-amber-900">Messages will require human review and may alert after hours until multilingual transcription is configured. Native English-only transcription cannot reliably triage Spanish or Haitian Creole. Test each language with real callers before relying on automatic deferral.</p>}
              {readiness.number && (
                <p>
                  Forward your MagicJack line to{" "}
                  <strong>{readiness.number}</strong> after testing.
                </p>
              )}
              <p className="text-gray-500">
                Calls use this menu: 1 for information, 2 to leave a message, 9 for urgent assistance. All messages are analyzed. Routine requests stay in the inbox; service issues alert during on-call hours; critical hazards and uncertain messages can alert at any hour.
              </p>
              <p className="text-gray-500">
                Turning the line off pauses alert delivery. Existing messages
                stay in the inbox. Configure a provider fallback for app outages
                before forwarding your public number.
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">
                Greeting and information
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center gap-3">
                <input
                  id="phone-enabled"
                  type="checkbox"
                  checked={config.enabled}
                  onChange={(e) =>
                    setConfig({ ...config, enabled: e.target.checked })
                  }
                />
                <Label htmlFor="phone-enabled">
                  Enable phone menu and urgent alerts
                </Label>
              </div>
              <div className="space-y-2">
                <Label htmlFor="greeting">Opening greeting</Label>
                <Textarea
                  id="greeting"
                  maxLength={500}
                  value={config.greeting}
                  onChange={(e) =>
                    setConfig({ ...config, greeting: e.target.value })
                  }
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="greeting-audio">Recorded multilingual menu URL (optional)</Label>
                <Input id="greeting-audio" type="url" placeholder="https://…/greeting.mp3" value={config.greetingAudioUrl || ""}
                  onChange={(e) => setConfig({ ...config, greetingAudioUrl: e.target.value || null })} />
                <p className="text-sm text-gray-500">Replaces the spoken opening menu. Use a public HTTPS audio recording with English, Spanish and Haitian Creole instructions: 1 for information, 2 to leave a message, 9 for an urgent problem. A fluent speaker should verify the Creole recording before use.</p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="information">
                  Hours, location, and payment information (press 1)
                </Label>
                <Textarea
                  id="information"
                  maxLength={2000}
                  rows={4}
                  value={config.information}
                  onChange={(e) =>
                    setConfig({ ...config, information: e.target.value })
                  }
                />
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">On-call contacts</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <p className="text-sm text-gray-500">
                Contacts ring in this order, then repeat until acknowledged or
                the attempt limit is reached. Answer and press 1 to acknowledge.
                Personal voicemail does not acknowledge the alert.
              </p>
              {config.contacts.map((contact, index) => (
                <div key={index} className="flex flex-wrap items-end gap-2">
                  <div className="min-w-40 flex-1 space-y-1">
                    <Label htmlFor={`contact-name-${index}`}>
                      Contact {index + 1}
                    </Label>
                    <Input
                      id={`contact-name-${index}`}
                      placeholder="Name"
                      maxLength={80}
                      value={contact.name}
                      onChange={(e) =>
                        setConfig({
                          ...config,
                          contacts: config.contacts.map((c, i) =>
                            i === index ? { ...c, name: e.target.value } : c,
                          ),
                        })
                      }
                    />
                  </div>
                  <div className="min-w-44 flex-1 space-y-1">
                    <Label htmlFor={`contact-number-${index}`}>
                      Telephone number
                    </Label>
                    <Input
                      id={`contact-number-${index}`}
                      type="tel"
                      placeholder="+19195551234"
                      value={contact.number}
                      onChange={(e) =>
                        setConfig({
                          ...config,
                          contacts: config.contacts.map((c, i) =>
                            i === index ? { ...c, number: e.target.value } : c,
                          ),
                        })
                      }
                    />
                  </div>
                  <Button
                    variant="ghost"
                    onClick={() =>
                      setConfig({
                        ...config,
                        contacts: config.contacts.filter((_, i) => i !== index),
                      })
                    }
                  >
                    Remove
                  </Button>
                </div>
              ))}
              {config.contacts.length < 3 && (
                <Button
                  variant="outline"
                  onClick={() =>
                    setConfig({
                      ...config,
                      contacts: [...config.contacts, { name: "", number: "" }],
                    })
                  }
                >
                  Add contact
                </Button>
              )}
              <div className="space-y-3 rounded-lg border p-4">
                <div className="flex items-center gap-3">
                  <input id="on-call-hours" type="checkbox" checked={config.onCallHoursEnabled}
                    onChange={(e) => setConfig({ ...config, onCallHoursEnabled: e.target.checked })} />
                  <Label htmlFor="on-call-hours">Use weekly on-call schedule</Label>
                </div>
                <p className="text-sm text-gray-500">Editable weekly coverage, Eastern time, including daylight saving changes. Switch weekends or any other day off. Service alerts wait for coverage; critical hazards and uncertain messages can still ring at any hour. Routine messages stay in the inbox. Calls already ringing may finish. Uncheck above for 24-hour coverage.</p>
                {(config.weeklySchedule ?? legacyWeek(config.onCallStart, config.onCallEnd)).map((day, index) => {
                  const update = (change: Partial<OnCallDay>) => setConfig({ ...config, weeklySchedule: (config.weeklySchedule ?? legacyWeek(config.onCallStart, config.onCallEnd)).map((entry, i) => i === index ? { ...entry, ...change } : entry) });
                  return <div key={weekdays[index]} className="space-y-2 rounded border p-3">
                    <div className="flex flex-wrap items-center gap-4"><Label className="w-24" htmlFor={`coverage-${index}`}>{weekdays[index]}</Label>
                      <label className="flex items-center gap-2 text-sm"><input id={`coverage-${index}`} type="checkbox" checked={day.enabled} disabled={!config.onCallHoursEnabled} onChange={e => update({ enabled: e.target.checked })} />{day.enabled ? "On call" : "Off"}</label>
                      {day.enabled && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={day.allDay} disabled={!config.onCallHoursEnabled} onChange={e => update({ allDay: e.target.checked })} />All day</label>}
                    </div>
                    {day.enabled && !day.allDay && <div className="grid grid-cols-2 gap-3"><div><Label htmlFor={`start-${index}`}>Start</Label><Input id={`start-${index}`} type="time" value={day.start} disabled={!config.onCallHoursEnabled} onChange={e => update({ start: e.target.value })} /></div><div><Label htmlFor={`end-${index}`}>End</Label><Input id={`end-${index}`} type="time" value={day.end} disabled={!config.onCallHoursEnabled} onChange={e => update({ end: e.target.value })} /></div>{day.start > day.end && <p className="col-span-2 text-xs text-gray-500">Ends the following day. Coverage carries past midnight even if the next day is Off.</p>}</div>}
                  </div>;
                })}
                <p className="text-xs text-gray-500">Changes take effect after Save phone settings. Existing daily hours are preserved until you change them.</p>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="retry">
                    Seconds between attempts (120–900)
                  </Label>
                  <Input
                    id="retry"
                    type="number"
                    min={120}
                    max={900}
                    value={config.retrySeconds}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        retrySeconds: Number(e.target.value),
                      })
                    }
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="attempts">Maximum alert calls (1–10)</Label>
                  <Input
                    id="attempts"
                    type="number"
                    min={1}
                    max={10}
                    value={config.maxAttempts}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        maxAttempts: Number(e.target.value),
                      })
                    }
                  />
                </div>
              </div>
              <Button disabled={busy === "settings"} onClick={save}>
                {busy === "settings" ? "Saving…" : "Save phone settings"}
              </Button>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
