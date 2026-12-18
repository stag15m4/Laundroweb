"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ShieldCheck } from "lucide-react";

export function PhoneEvidence({ id, recordingSid, preservedAt, onPreserved }: {
  id: string; recordingSid: string | null; preservedAt?: string | null; onPreserved: () => void;
}) {
  const [saved, setSaved] = useState(preservedAt);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const archiveDate = saved || preservedAt;
  const url = "/api/phone/messages/" + encodeURIComponent(id) + "/evidence";
  async function preserve() {
    if (!window.confirm("Preserve a fixed copy of this voicemail and all current notes? Later notes will not change this archive.")) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      const body = await response.json();
      if (!response.ok || !body.preservedAt) throw new Error(body.message || "Evidence was not saved.");
      setSaved(body.preservedAt);
      onPreserved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not preserve evidence.");
    } finally {
      setBusy(false);
    }
  }
  if (!recordingSid && !archiveDate) return null;
  return <div className="rounded-lg border p-3 space-y-2">
    <div className="flex items-center gap-2 text-sm font-semibold"><ShieldCheck className="h-4 w-4" /> Evidence</div>
    {archiveDate ? <>
      <p className="text-xs text-gray-600">Preserved {new Date(archiveDate).toLocaleString()}. Fixed snapshot of the call and notes at that time.</p>
      <div className="flex flex-wrap gap-3 text-sm">
        <a className="underline font-medium" href={url + "?format=zip"} download>Download ZIP</a>
        <a className="underline" href={url + "?format=wav"} download>Audio (WAV)</a>
        <a className="underline" href={url + "?format=pdf"} download>Notes (PDF)</a>
        <a className="underline" href={url + "?format=txt"} download>Notes (text)</a>
        <a className="underline" href={url + "?format=json"} download>Metadata (JSON)</a>
      </div>
      <p className="text-xs text-gray-600">Upload the audio and notes to the matching UniFi Protect Case File. Keep the entire signed ZIP (including verification guide, manifest and signature) with the UniFi case. Upload is manual; Laundroweb does not verify import.</p>
    </> : <Button size="sm" variant="outline" disabled={busy} onClick={preserve}>{busy ? "Preserving…" : "Preserve as Evidence"}</Button>}
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
  </div>;
}
