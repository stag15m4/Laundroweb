import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

test("refund links are many-to-many, explicitly associated, idempotent and auditable without changing decisions or calls", { skip: !process.env.PHONE_TEST_DATABASE_URL }, async () => {
  const saved = process.env.DATABASE_URL;
  process.env.DATABASE_URL = process.env.PHONE_TEST_DATABASE_URL;
  const { prisma } = await import("../src/lib/prisma");
  const { phoneAliases, setRefundPhoneLink } = await import("../src/lib/phone/refund-links");
  const refunds: string[] = [], messages: string[] = [];
  try {
    assert.deepEqual(phoneAliases("(919) 555-1234"), ["+19195551234", "19195551234", "9195551234"]);
    assert.deepEqual(phoneAliases("+1 919-555-1234"), phoneAliases("9195551234"));
    assert.deepEqual(phoneAliases("123"), []);
    assert.deepEqual(phoneAliases("name"), []);
    const owner = { id: "test-owner-" + randomUUID(), name: "Test owner" };
    for (let i = 0; i < 2; i++) {
      refunds.push((await prisma.refundRequest.create({ data: {
        customerName: "Test customer", customerPhone: "(919) 555-1234", customerAddress: "Test address",
        machineLabel: "W1", issueDate: new Date(), description: "Test",
        transactionAmount: 6, amountRequested: 6, status: "PENDING", certifiedAccurate: true,
      }})).id);
      messages.push((await prisma.phoneMessage.create({ data: {
        caller: i ? "+19195550000" : "+19195551234", callSid: "CA" + randomUUID().replaceAll("-", ""),
        status: i ? "RESOLVED" : "OPEN",
      }})).id);
    }
    assert.equal(await prisma.refundPhoneLink.count({ where: { refundId: { in: refunds } } }), 0);
    assert.equal((await setRefundPhoneLink(refunds[0], messages[0], "link", owner)).changed, true);
    assert.equal((await setRefundPhoneLink(refunds[0], messages[0], "link", owner)).changed, false);
    await setRefundPhoneLink(refunds[0], messages[1], "link", owner);
    await setRefundPhoneLink(refunds[1], messages[0], "link", owner);
    assert.equal(await prisma.refundPhoneLink.count({ where: { refundId: refunds[0], active: true } }), 2);
    assert.equal(await prisma.refundPhoneLink.count({ where: { messageId: messages[0], active: true } }), 2);
    await setRefundPhoneLink(refunds[0], messages[0], "unlink", owner);
    assert.equal((await setRefundPhoneLink(refunds[0], messages[0], "unlink", owner)).changed, false);
    await setRefundPhoneLink(refunds[0], messages[0], "link", owner);
    const link = await prisma.refundPhoneLink.findUniqueOrThrow({ where: { refundId_messageId: { refundId: refunds[0], messageId: messages[0] } }, include: { events: true } });
    assert.equal(link.active, true);
    assert.equal(link.events.filter(e => e.action === "LINKED").length, 2);
    assert.equal(link.events.filter(e => e.action === "UNLINKED").length, 1);
    assert.ok(link.events.every(e => e.actorId === owner.id && e.actorName === owner.name));
    await assert.rejects(setRefundPhoneLink(refunds[0], "not-found", "link", owner));
    assert.equal((await prisma.refundRequest.findUniqueOrThrow({ where: { id: refunds[0] } })).status, "PENDING");
    assert.equal((await prisma.phoneMessage.findUniqueOrThrow({ where: { id: messages[1] } })).status, "RESOLVED");
  } finally {
    await prisma.refundPhoneLinkEvent.deleteMany({ where: { link: { refundId: { in: refunds } } } });
    await prisma.refundPhoneLink.deleteMany({ where: { refundId: { in: refunds } } });
    await prisma.refundRequest.deleteMany({ where: { id: { in: refunds } } });
    await prisma.phoneMessage.deleteMany({ where: { id: { in: messages } } });
    await prisma.$disconnect();
    if (saved === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = saved;
  }
});
