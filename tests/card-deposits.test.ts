import { test } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { parseDeposits, depositKey, depositSummary } from "../src/lib/card-deposits";
import { createHash } from "node:crypto";

test("validates deposits and detects duplicates without collapsing genuinely distinct bank references", () => {
  const d = { date: "2026-01-12", amount: "7.50" };
  assert.equal(depositKey(parseDeposits({ deposits: [d] })[0]), "posted:2026-01-12:7.50");
  assert.throws(() => parseDeposits({ deposits: [d, { ...d, amount: 7.5 }] }), /duplicate/i);
  assert.throws(() => parseDeposits({ deposits: [d, { ...d, pending: true }] }), /duplicate/i);
  assert.throws(() => parseDeposits({ deposits: [{ ...d, date: "2026-02-30" }] }), /date/i);
  assert.throws(() => parseDeposits({ deposits: [{ ...d, amount: "-1.00" }] }), /positive/i);
  assert.equal(parseDeposits({ deposits: [{ ...d, reference: "a" }, { ...d, reference: "b" }] }).length, 2);
  assert.match(depositSummary(parseDeposits({ deposits: [{ ...d, pending: true }] })), /\$7.50 pending as of 2026-01-12/);
});

test("Alfred rejects unauthorized and malformed confirmation requests without a database", async () => {
  process.env.ALFRED_SERVICE_TOKEN = "card-deposit-test-token";
  const { POST, GET } = await import("../src/app/api/alfred/card-deposits/route");
  const url = "https://example.com/api/alfred/card-deposits";
  const req = (body: unknown, token = "card-deposit-test-token") => new NextRequest(url, { method: "POST", body: JSON.stringify(body), headers: { "x-alfred-token": token, "content-type": "application/json" } });
  assert.equal((await GET(new NextRequest(url))).status, 401);
  assert.equal((await POST(req({}, "wrong"))).status, 401);
  assert.equal((await POST(req({ confirmationToken: "a", deposits: [] }))).status, 400);
  assert.equal((await POST(req({ deposits: [] }))).status, 400);
});

test("transactional deposit workflow", { skip: !process.env.CARD_DEPOSIT_TEST_DATABASE_URL }, async () => {
  process.env.DATABASE_URL = process.env.CARD_DEPOSIT_TEST_DATABASE_URL;
  process.env.ALFRED_SERVICE_TOKEN = "card-deposit-test-token";
  const { prisma } = await import("../src/lib/prisma");
  const { POST, GET } = await import("../src/app/api/alfred/card-deposits/route");
  const url = "https://example.com/api/alfred/card-deposits";
  const headers = { "x-alfred-token": "card-deposit-test-token", "content-type": "application/json" };
  const post = (body: unknown) => POST(new NextRequest(url, { method: "POST", body: JSON.stringify(body), headers }));
  const ref = `card-test-${Date.now()}`;
  const body = { deposits: [{ date: "2026-01-12", amount: 45.67, pending: true, reference: ref }] };
  const tokens: string[] = [];
  try {
    const before = await prisma.revenueEntry.count();
    const proposal = await (await post(body)).json();
    tokens.push(proposal.confirmationToken);
    assert.equal(proposal.status, "proposed");
    assert.equal(await prisma.cardDeposit.count({ where: { reference: ref } }), 0);
    const confirmed = await (await post({ confirmationToken: proposal.confirmationToken })).json();
    assert.equal(confirmed.status, "confirmed");
    assert.equal((await post({ confirmationToken: proposal.confirmationToken })).status, 409);
    assert.equal((await post(body)).status, 409);
    const match = await post({ deposits: [{ date: "2026-01-13", amount: 45.67 }] });
    assert.equal(match.status, 409);
    assert.equal((await match.json()).candidates[0].id, confirmed.recordIds[0]);
    const reconciliation = await (await post({ deposits: [{ date: "2026-01-13", amount: 45.67, pendingId: confirmed.recordIds[0], reference: ref }] })).json();
    tokens.push(reconciliation.confirmationToken);
    assert.equal((await post({ confirmationToken: reconciliation.confirmationToken })).status, 200);
    const ledger = await (await GET(new NextRequest(`${url}?from=2026-01-13&to=2026-01-13`, { headers }))).json();
    assert.ok(ledger.deposits.some((d: { id: string; postedDate: string }) => d.id === confirmed.recordIds[0] && d.postedDate.startsWith("2026-01-13")));
    const all = await (await GET(new NextRequest(url, { headers }))).json();
    assert.ok(all.deposits.some((d: { id: string }) => d.id === confirmed.recordIds[0]));
    assert.equal(await prisma.cardDeposit.count({ where: { reference: ref } }), 1);
    assert.equal(await prisma.revenueEntry.count(), before);
    const exp = await (await post({ deposits: [{ date: "2026-01-14", amount: 12.34, reference: ref + "-expired" }] })).json();
    tokens.push(exp.confirmationToken);
    await prisma.alfredProposal.update({ where: { tokenHash: createHash("sha256").update(exp.confirmationToken).digest("hex") }, data: { expiresAt: new Date(0) } });
    assert.equal((await post({ confirmationToken: exp.confirmationToken })).status, 410);
  } finally {
    await prisma.cardDeposit.deleteMany({ where: { reference: { startsWith: ref } } });
    await prisma.alfredProposal.deleteMany({ where: { tokenHash: { in: tokens.map(t => createHash("sha256").update(t).digest("hex")) } } });
    await prisma.$disconnect();
  }
});
