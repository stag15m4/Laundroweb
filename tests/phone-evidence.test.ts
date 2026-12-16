import assert from "node:assert/strict";
import { test } from "node:test";
import { evidenceZip, evidencePdf, readEvidenceAudio, sha256 } from "../src/lib/phone/evidence";

test("WAV retrieval preserves exact provider bytes and rejects invalid data", async () => {
  const wav = Buffer.alloc(48);
  wav.write("RIFF"); wav.write("WAVE", 8);
  const bytes = await readEvidenceAudio(new Response(new Uint8Array(wav)));
  assert.deepEqual(bytes, wav);
  assert.equal(sha256(bytes), sha256(wav));
  await assert.rejects(readEvidenceAudio(new Response("not audio")));
  await assert.rejects(readEvidenceAudio(new Response(null, { status: 404 })));
});

test("archive preserves the exact entries with ZIP local and central directory records", () => {
  const audio = Buffer.from("example audio");
  const notes = Buffer.from("Kreyòl — español", "utf8");
  const zip = evidenceZip([{ name: "audio.wav", bytes: audio }, { name: "notes.txt", bytes: notes }]);
  let pos = 0;
  for (const expected of [audio, notes]) {
    assert.equal(zip.readUInt32LE(pos), 0x04034b50);
    const size = zip.readUInt32LE(pos + 18);
    const nameSize = zip.readUInt16LE(pos + 26);
    assert.deepEqual(zip.subarray(pos + 30 + nameSize, pos + 30 + nameSize + size), expected);
    pos += 30 + nameSize + size;
  }
  assert.equal(zip.readUInt32LE(pos), 0x02014b50);
  assert.equal(zip.readUInt32LE(zip.length - 22), 0x06054b50);
  assert.equal(zip.readUInt16LE(zip.length - 12), 2);
  assert.throws(() => evidenceZip([{ name: "../bad", bytes: notes }]));
});

test("notes PDF is generated for multilingual and long notes", () => {
  const pdf = evidencePdf("Kreyòl — español\n" + "long note ".repeat(3000));
  assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
});
