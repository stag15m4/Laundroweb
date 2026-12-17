import { createHash } from "node:crypto";
import { jsPDF } from "jspdf";

export const MAX_EVIDENCE_AUDIO = 16 * 1024 * 1024;
export const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

export function isWave(bytes: Uint8Array) {
  const b = Buffer.from(bytes);
  return b.length > 44 && b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WAVE";
}

export async function readEvidenceAudio(response: Response) {
  if (!response.ok || !response.body) throw new Error("Recording unavailable");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_EVIDENCE_AUDIO) throw new Error("Recording exceeds archive limit");
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
  const bytes = Buffer.concat(chunks, size);
  if (!isWave(bytes)) throw new Error("Provider did not return WAV audio");
  return bytes;
}

export type EvidenceSnapshot = {
  version: 1;
  preservedAt: string;
  signingKeyFingerprint: string;
  preservedBy: { id: string; name: string };
  audio: { filename: string; bytes: number; sha256: string; source: string };
  message: {
    id: string; caller: string; customerName: string | null; callSid: string;
    recordingSid: string | null; createdAt: Date; updatedAt: Date;
    duration: number | null; transcript: string | null; transcriptLanguage: string | null;
    transcriptionSource: string | null; transcriptionError: string | null; englishSummary: string | null;
    urgent: boolean; status: string; triageLevel: string; triageReason: string | null;
    triageSource: string | null; triagedAt: Date | null;
    acknowledgedAt: Date | null; acknowledgedBy: string | null;
    resolvedAt: Date | null; resolvedBy: string | null;
    notes: { id: string; body: string; createdAt: Date; authorName: string; authorId: string | null }[];
    refundLinks?: { refund: { id: string; customerName: string; machineLabel: string; issueDate: Date; description: string; transactionAmount: string; amountRequested: string; status: string; reviewNotes: string | null; reviewedAt: Date | null; reviewedBy: string | null }; events: { id: string; action: string; actorName: string; createdAt: Date }[] }[];
    attempts: { id: string; sequence: number; contactName: string; status: string; createdAt: Date; error: string | null }[];
  };
};

export function evidenceText(s: EvidenceSnapshot) {
  const m = s.message;
  const val = (v: unknown) => v == null || v === "" ? "Not recorded" : String(v);
  const when = (v: Date | string | null) => v ? new Date(v).toISOString() : "Not recorded";
  return [
    "CLINTON LAUNDRY WORKS — PHONE EVIDENCE",
    "Original provider voicemail; timestamps in UTC.",
    "Preserved: " + s.preservedAt + " by " + s.preservedBy.name,
    "Received: " + when(m.createdAt),
    "Caller: " + m.caller, "Customer: " + val(m.customerName),
    "Duration (seconds): " + val(m.duration),
    "Laundroweb ID: " + m.id, "Twilio call SID: " + m.callSid,
    "Twilio recording SID: " + val(m.recordingSid),
    "Audio: " + s.audio.filename, "Audio SHA-256: " + s.audio.sha256,
    "Signing public key SHA-256 (SPKI DER): " + s.signingKeyFingerprint,
    "Status at preservation: " + m.status,
    "Acknowledged: " + when(m.acknowledgedAt) + " by " + val(m.acknowledgedBy),
    "Resolved: " + when(m.resolvedAt) + " by " + val(m.resolvedBy),
    "", "TRANSCRIPT (automated; may contain errors)",
    "Language: " + val(m.transcriptLanguage), "Source: " + val(m.transcriptionSource),
    "Transcription error: " + val(m.transcriptionError), val(m.transcript),
    "", "AI SUMMARY (not a verbatim transcript)", val(m.englishSummary),
    "", "TRIAGE", m.triageLevel + " — " + val(m.triageReason),
    "Source: " + val(m.triageSource), "Analyzed: " + when(m.triagedAt),
    "", "ACTION NOTES (as recorded at preservation)",
    ...(m.notes.length ? m.notes.flatMap(n => [when(n.createdAt) + " — " + n.authorName, n.body, ""]) : ["No notes recorded."]),
    "", "LINKED REFUND REQUESTS (at preservation; not proof of payment)",
    ...(m.refundLinks?.length ? m.refundLinks.flatMap(({refund: r, events}) => [
      "Refund ID: " + r.id + " | Customer: " + r.customerName + " | Unit: " + r.machineLabel,
      "Issue: " + when(r.issueDate) + " | Status: " + r.status,
      "Amount paid: $" + r.transactionAmount + " | Requested: $" + r.amountRequested,
      "Submitted description: " + r.description,
      "Review: " + val(r.reviewNotes) + " | " + val(r.reviewedBy) + " | " + when(r.reviewedAt),
      ...events.map(event => event.action + " — " + event.actorName + " — " + when(event.createdAt)), "",
    ]) : ["No linked refund requests at preservation."]),
    "", "ALERT CALL HISTORY",
    ...(m.attempts.length ? m.attempts.map(a => when(a.createdAt) + " — #" + a.sequence + " " + a.contactName + ": " + a.status + (a.error ? " — " + a.error : "")) : ["No alert attempts."]),
    "", "This snapshot does not include changes made after preservation. Verify the audio against the SHA-256 in this report.",
  ].join("\n") + "\n";
}

// Built-in PDF fonts support Latin-1. Preserve any other characters as explicit
// Unicode code-point escapes in the PDF; the UTF-8 text and JSON are exact.
export function evidencePdf(text: string) {
  const doc = new jsPDF({ unit: "pt", format: "letter" });
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  const printable = Array.from(text).map(c => {
    const n = c.codePointAt(0)!;
    return c === "\n" || (n >= 32 && n <= 126) || (n >= 160 && n <= 255) ? c : "[U+" + n.toString(16).toUpperCase() + "]";
  }).join("");
  let y = 45;
  for (const line of printable.split("\n")) {
    const wrapped = line ? doc.splitTextToSize(line, 522) as string[] : [""];
    for (const segment of wrapped) {
      if (y > 740) { doc.addPage(); y = 45; }
      doc.text(segment, 45, y);
      y += 14;
    }
  }
  return Buffer.from(doc.output("arraybuffer"));
}

// ZIP32 stored entries; the bounded recording and generated metadata are tiny
// relative to ZIP32 limits. No compression or mutable paths.
function crc32(bytes: Uint8Array) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function evidenceZip(entries: { name: string; bytes: Uint8Array }[]) {
  const local: Buffer[] = [], central: Buffer[] = [];
  let offset = 0, centralLength = 0;
  for (const entry of entries) {
    if (!/^[a-zA-Z0-9._-]+$/.test(entry.name)) throw new Error("Invalid archive name");
    const name = Buffer.from(entry.name), bytes = Buffer.from(entry.bytes), crc = crc32(bytes);
    const l = Buffer.alloc(30);
    l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(20, 4);
    l.writeUInt16LE(33, 12); l.writeUInt32LE(crc, 14);
    l.writeUInt32LE(bytes.length, 18); l.writeUInt32LE(bytes.length, 22); l.writeUInt16LE(name.length, 26);
    local.push(l, name, bytes);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6);
    c.writeUInt16LE(33, 14); c.writeUInt32LE(crc, 16); c.writeUInt32LE(bytes.length, 20);
    c.writeUInt32LE(bytes.length, 24); c.writeUInt16LE(name.length, 28); c.writeUInt32LE(offset, 42);
    central.push(c, name);
    offset += l.length + name.length + bytes.length;
    centralLength += c.length + name.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralLength, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, ...central, end]);
}
