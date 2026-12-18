import { outboundOriginAllowed } from "@/lib/phone/origin";
import { prisma } from "@/lib/prisma";
import { denied, phoneUser } from "@/lib/phone/access";
import { recordingPattern } from "@/lib/phone/core";
import { providerAuth, providerReady } from "@/lib/phone/provider";
import { readEvidenceAudio, sha256, evidenceText, evidencePdf, evidenceZip, type EvidenceSnapshot } from "@/lib/phone/evidence";

import { signingKey, evidencePublicKey, evidenceReadme, signEvidence, verifyEvidence } from "@/lib/phone/evidence-signing";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };
const fail = (message: string, status: number) => Response.json({ message }, { status, headers: { "Cache-Control": "private, no-store" } });

export async function POST(request: Request, context: Context) {
  const user = await phoneUser(true);
  if (!user) return denied();
  // Require a same-origin browser mutation, as on other owner phone routes.
  if (!outboundOriginAllowed(request) || request.headers.get("content-type") !== "application/json")
    return fail("Invalid evidence request.", 403);
  const { id } = await context.params;
  const prior = await prisma.phoneEvidence.findUnique({ where: { messageId: id }, select: { preservedAt: true } });
  if (prior) return Response.json({ preservedAt: prior.preservedAt });
  const m = await prisma.phoneMessage.findUnique({ where: { id }, select: {
    id: true, caller: true, customerName: true, callSid: true, recordingSid: true, createdAt: true, updatedAt: true,
    duration: true, transcript: true, transcriptLanguage: true, transcriptionSource: true, transcriptionError: true, englishSummary: true,
    urgent: true, status: true, triageLevel: true, triageReason: true, triageSource: true, triagedAt: true,
    acknowledgedAt: true, acknowledgedBy: true, resolvedAt: true, resolvedBy: true,
    notes: { orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { id: true, body: true, createdAt: true, authorName: true, authorId: true } },
    refundLinks: { where: { active: true }, orderBy: { id: "asc" }, select: {
      refund: { select: { id: true, customerName: true, machineLabel: true, issueDate: true, description: true, transactionAmount: true, amountRequested: true, status: true, reviewNotes: true, reviewedAt: true, reviewedBy: true } },
      events: { orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { id: true, action: true, actorName: true, createdAt: true } },
    } },
    attempts: { orderBy: { sequence: "asc" }, select: { id: true, sequence: true, contactName: true, status: true, createdAt: true, error: true } },
  } });
  if (!m) return fail("Message not found.", 404);
  if (!m.recordingSid || !recordingPattern.test(m.recordingSid)) return fail("No voicemail recording is available to preserve.", 409);
  if (!providerReady()) return fail("Telephone provider is not configured.", 503);
  let key: ReturnType<typeof signingKey>;
  try { key = signingKey(); }
  catch { return fail("Evidence signing is not configured. Contact the owner before preserving this recording.", 503); }
  const signing = evidencePublicKey(key);
  let audio: Buffer;
  try {
    const response = await fetch("https://api.twilio.com/2010-04-01/Accounts/" + process.env.TWILIO_ACCOUNT_SID + "/Recordings/" + m.recordingSid + ".wav", {
      headers: { Authorization: providerAuth() }, signal: AbortSignal.timeout(20000), cache: "no-store",
    });
    audio = await readEvidenceAudio(response);
  } catch {
    return fail("Could not retrieve the original voicemail. Nothing was archived; try again.", 502);
  }
  const preservedAt = new Date();
  const snapshot: EvidenceSnapshot = { version: 1, preservedAt: preservedAt.toISOString(), signingKeyFingerprint: signing.fingerprint, preservedBy: { id: user.id, name: user.name },
    audio: { filename: "voicemail.wav", bytes: audio.length, sha256: sha256(audio), source: "Twilio Recording resource (WAV)" }, message: { ...m, refundLinks: m.refundLinks.map(link => ({ ...link, refund: { ...link.refund, transactionAmount: link.refund.transactionAmount.toString(), amountRequested: link.refund.amountRequested.toString() } })) } };
  const json = JSON.stringify(snapshot, null, 2);
  const reportText = evidenceText(snapshot);
  const reportPdf = evidencePdf(reportText);
  const readme = evidenceReadme(signing.fingerprint);
  const files = [
    { name: "voicemail.wav", bytes: audio },
    { name: "call-notes.pdf", bytes: reportPdf },
    { name: "call-notes.txt", bytes: Buffer.from(reportText, "utf8") },
    { name: "metadata.json", bytes: Buffer.from(json, "utf8") },
    { name: "README.txt", bytes: Buffer.from(readme, "utf8") },
    { name: "signing-public-key.pem", bytes: Buffer.from(signing.pem, "utf8") },
  ];
  const signed = signEvidence(files, key);
  // An empty update makes retries idempotent and never replaces archived bytes.
  try {
    const archived = await prisma.phoneEvidence.upsert({ where: { messageId: id }, update: {},
      create: { messageId: id, preservedAt, snapshot: json, audio, audioSha256: snapshot.audio.sha256, reportText, reportPdf, readme, manifest: signed.manifest, signature: signed.signature, publicKey: signing.pem },
      select: { preservedAt: true } });
    return Response.json({ preservedAt: archived.preservedAt });
  } catch {
    // A concurrent request may have won the unique-constraint race.
    const winner = await prisma.phoneEvidence.findUnique({ where: { messageId: id }, select: { preservedAt: true } });
    if (winner) return Response.json({ preservedAt: winner.preservedAt });
    return fail("Could not save evidence. Nothing was confirmed archived; try again.", 500);
  }
}

export async function GET(request: Request, context: Context) {
  if (!(await phoneUser(true))) return denied();
  const { id } = await context.params;
  const format = new URL(request.url).searchParams.get("format") || "zip";
  if (!["zip", "wav", "pdf", "txt", "json"].includes(format)) return fail("Invalid format.", 400);
  const row = await prisma.phoneEvidence.findUnique({ where: { messageId: id } });
  if (!row) return fail("Preserve the call before downloading evidence.", 404);
  const audio = Buffer.from(row.audio);
  if (sha256(audio) !== row.audioSha256) return fail("Archived audio integrity check failed.", 500);
  const snapshot = JSON.parse(row.snapshot) as EvidenceSnapshot;
  if (snapshot.audio.sha256 !== row.audioSha256) return fail("Archived metadata integrity check failed.", 500);
  const text = Buffer.from(row.reportText, "utf8");
  const json = Buffer.from(row.snapshot, "utf8");
  const pdf = Buffer.from(row.reportPdf);
  const files = [
    { name: "voicemail.wav", bytes: audio }, { name: "call-notes.pdf", bytes: pdf },
    { name: "call-notes.txt", bytes: text }, { name: "metadata.json", bytes: json },
    { name: "README.txt", bytes: Buffer.from(row.readme, "utf8") },
    { name: "signing-public-key.pem", bytes: Buffer.from(row.publicKey, "utf8") },
  ];
  if (!verifyEvidence(files, row.manifest, row.signature, row.publicKey)) return fail("Archived evidence signature or file digests failed verification.", 500);
  let bytes: Buffer, mime: string;
  if (format === "wav") { bytes = audio; mime = "audio/wav"; }
  else if (format === "txt") { bytes = text; mime = "text/plain; charset=utf-8"; }
  else if (format === "json") { bytes = json; mime = "application/json"; }
  else if (format === "pdf") { bytes = pdf; mime = "application/pdf"; }
  else {
    bytes = evidenceZip([...files, { name: "SHA256SUMS.txt", bytes: Buffer.from(row.manifest, "utf8") },
      { name: "SHA256SUMS.sig", bytes: Buffer.from(row.signature) }]);
    mime = "application/zip";
  }
  const filename = "CLW-phone-evidence-" + id.replace(/[^a-zA-Z0-9_-]/g, "") + "." + format;
  return new Response(new Uint8Array(bytes), { headers: { "Content-Type": mime, "Content-Disposition": 'attachment; filename="' + filename + '"',
    "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
}
