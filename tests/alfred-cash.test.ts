import { test } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";

// Run only against an empty disposable database.
test("owner-reviewed physical cash deposits", {skip:!process.env.CLW_CASH_TEST_DATABASE_URL}, async () => {
  process.env.DATABASE_URL = process.env.CLW_CASH_TEST_DATABASE_URL;
  process.env.ALFRED_SERVICE_TOKEN = "local-test";
  const { prisma } = await import("../src/lib/prisma");
  const { POST } = await import("../src/app/api/alfred/cash-deposits/route");
  const { cashBalance } = await import("../src/lib/cash-balance");
  const post = (body:object, token="local-test") => POST(new NextRequest("http://localhost/api/alfred/cash-deposits",
    {method:"POST",headers:{"X-Alfred-Token":token},body:JSON.stringify(body)}));
  const row = {date:"2026-12-20",amountCents:12000,bank:"108",source:"xero",reference:"transfer-test"};
  try {
    assert.equal(await prisma.alfredProposal.count(),0);
    assert.equal(await cashBalance(prisma),0);
    assert.equal((await post(row,"wrong")).status,401);
    assert.equal((await post(row)).status,409);
    await prisma.coinChangerLog.create({data:{date:new Date(),amount:300}});
    const proposed = await (await post(row)).json();
    assert.equal(proposed.status,"proposed");
    assert.equal(await prisma.cashDeposit.count(),0);
    const confirm = {confirmationToken:proposed.confirmationToken};
    assert.equal((await post({...confirm,amount:1})).status,400);
    assert.equal((await post(confirm)).status,200);
    assert.equal(await cashBalance(prisma),180);
    assert.equal(await prisma.revenueEntry.count(),0);
    assert.equal((await (await post(confirm)).json()).error,"already_confirmed");
    assert.equal((await post({...row,reference:"other"})).status,409);
    assert.equal((await post({...row,amountCents:5000})).status,409);
    const next = {...row,reference:"another",amountCents:9000};
    const stale = await (await post(next)).json();
    await prisma.coinChangerLog.create({data:{date:new Date(),amount:1}});
    assert.equal((await (await post({confirmationToken:stale.confirmationToken})).json()).error,"stale_balance");
    const exp = await (await post(next)).json();
    await prisma.alfredProposal.updateMany({where:{resource:"cash-deposits",consumedAt:null},data:{expiresAt:new Date(0)}});
    assert.equal((await post({confirmationToken:exp.confirmationToken})).status,410);
    assert.equal(await prisma.cashDeposit.count(),1);
  } finally { await prisma.$disconnect(); }
});
