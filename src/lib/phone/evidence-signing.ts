import { createHash, createPrivateKey, createPublicKey, sign, verify, type KeyObject } from "node:crypto";

export type EvidenceFile = { name: string; bytes: Uint8Array };
const digest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

export function signingKey(encoded = process.env.PHONE_EVIDENCE_SIGNING_KEY) {
  if (!encoded) throw new Error("Evidence signing key is not configured");
  const key = createPrivateKey({ key: Buffer.from(encoded, "base64"), format: "der", type: "pkcs8" });
  if (key.asymmetricKeyType !== "ed25519") throw new Error("Expected an Ed25519 signing key");
  return key;
}

export function evidencePublicKey(key: KeyObject) {
  const pub = createPublicKey(key);
  if (pub.asymmetricKeyType !== "ed25519") throw new Error("Expected an Ed25519 public key");
  return {
    pem: pub.export({ format: "pem", type: "spki" }).toString(),
    fingerprint: digest(pub.export({ format: "der", type: "spki" })),
  };
}

export function evidenceManifest(files: EvidenceFile[]) {
  const names = new Set<string>();
  return files.map(({ name, bytes }) => {
    if (!/^[A-Za-z0-9._-]+$/.test(name) || names.has(name) || name === "." || name === "..") throw new Error("Invalid evidence filename");
    names.add(name);
    return digest(bytes) + "  " + name + "\n";
  }).join("");
}

export function signEvidence(files: EvidenceFile[], key: KeyObject) {
  if (key.asymmetricKeyType !== "ed25519" || key.type !== "private") throw new Error("Expected an Ed25519 private key");
  const manifest = evidenceManifest(files);
  const signature = sign(null, Buffer.from(manifest, "utf8"), key);
  return { manifest, signature };
}

export function verifyEvidence(files: EvidenceFile[], manifest: string, signature: Uint8Array, publicKeyPem: string) {
  try {
    const key = createPublicKey(publicKeyPem);
    return key.asymmetricKeyType === "ed25519" && manifest === evidenceManifest(files) &&
      verify(null, Buffer.from(manifest, "utf8"), key, signature);
  } catch {
    return false;
  }
}

export function evidenceReadme(fingerprint: string) {
  return [
    "CLINTON LAUNDRY WORKS — EVIDENCE PRESERVATION AND VERIFICATION",
    "",
    "Purpose: preserve a selected incoming voicemail and its associated Laundroweb",
    "records for the incident/case file. This is an export, not a legal certification.",
    "",
    "WHAT IS INCLUDED",
    "- voicemail.wav: exact bytes retrieved from the authenticated Twilio Recording",
    "  resource as WAV. Laundroweb does not trim, edit, or re-encode these bytes.",
    "  The provider may have transformed the media before serving WAV.",
    "- call-notes.pdf: readable contemporaneous snapshot report with caller details,",
    "  provider IDs, timestamps, author-attributed notes, and the automated transcript.",
    "  Any linked refund information is a snapshot of the request and review at",
    "  preservation; it is not proof that a refund was paid.",
    "- call-notes.txt and metadata.json: exact UTF-8 report and structured snapshot.",
    "  These retain characters that may be escaped in the PDF.",
    "- SHA256SUMS.txt: SHA-256 digest of each original exported file, including",
    "  this guide and the public key. Do not change these files.",
    "- SHA256SUMS.sig: binary Ed25519 signature of the exact SHA256SUMS.txt bytes.",
    "- signing-public-key.pem: public verification key supplied for convenience.",
    "",
    "PROVENANCE AND LIMITS",
    "The snapshot records the reported call receipt time, the preservation time",
    "(server clock, UTC), Twilio call/recording IDs, and the preserving owner account.",
    "Notes retain original author and entry time; they may have been written after",
    "the call. The transcript and AI summary are derived and can be inaccurate.",
    "The signature establishes integrity since preservation if the signing key",
    "is trusted. It does not establish who spoke, that statements were true,",
    "that the provider recording is complete, or an independently certified time.",
    "This is not a Twilio or UniFi signature. No trusted timestamp authority is used.",
    "A compromised signing key or privileged system administrator before preservation",
    "could undermine trust. The original remains in Twilio until separately deleted.",
    "Signature verification is not encryption and does not guarantee admissibility.",
    "",
    "VERIFY INDEPENDENTLY",
    "Expected SHA-256 of DER-encoded signing public key (SPKI):",
    fingerprint,
    "IMPORTANT: Get the trusted public key or fingerprint independently from the",
    "CLW evidence custodian (preferably recorded before the incident). A key supplied",
    "only inside this archive cannot establish who signed it. Compare the independently",
    "trusted key fingerprint, not merely the fingerprint printed in this document.",
    "From the extracted directory, with OpenSSL 3 and standard SHA-256 utilities:",
    "",
    "openssl pkey -pubin -in signing-public-key.pem -outform DER | openssl dgst -sha256",
    "openssl pkeyutl -verify -pubin -inkey signing-public-key.pem -rawin -in SHA256SUMS.txt -sigfile SHA256SUMS.sig",
    "sha256sum -c SHA256SUMS.txt",
    "On macOS use: shasum -a 256 -c SHA256SUMS.txt",
    "On Windows, Get-FileHash -Algorithm SHA256 can compare each named file to",
    "the signed manifest. Both signature and EVERY file digest must match.",
    "If verification fails, retain the package unchanged and notify the custodian.",
    "",
    "CUSTODY AND STORAGE",
    "Keep the complete signed ZIP unchanged; upload it to the related UniFi Protect",
    "case if supported, or retain all extracted files together in authorized storage.",
    "Upload WAV and PDF separately for convenient access; the WAV alone is not a",
    "complete signed evidence package. Verify that files are present and playable.",
    "Record case identifier, who transferred/accessed it, when, and to whom.",
    "Laundroweb does not monitor the subsequent custody chain or confirm UniFi import.",
    "If additional notes are needed, keep them as separately dated supplements.",
    "Keep a separate secure backup; limit access to authorized individuals."
  ].join("\n") + "\n";
}
