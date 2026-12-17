import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

export function phoneAliases(value: string) {
  const input = value.trim();
  if (!/^[+()0-9.\s-]+$/.test(input)) return [];
  const digits = input.replace(/\D/g, "");
  const international = !input.startsWith("+") && digits.length === 10 ? "1" + digits : digits;
  if (!/^[1-9]\d{6,14}$/.test(international)) return [];
  return [...new Set(["+" + international, international, ...(/^1\d{10}$/.test(international) ? [international.slice(1)] : [])])];
}

export const linkedCallSelect = {
  id: true, caller: true, customerName: true, createdAt: true, duration: true,
  recordingSid: true, transcript: true, englishSummary: true, status: true,
  notes: { orderBy: [{ createdAt: "asc" as const }, { id: "asc" as const }],
    select: { id: true, body: true, authorName: true, createdAt: true } },
} satisfies Prisma.PhoneMessageSelect;

export const linkedRefundSelect = {
  id: true, machineLabel: true, customerName: true, issueDate: true, amountRequested: true, status: true,
} satisfies Prisma.RefundRequestSelect;

export class RefundLinkError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

export async function setRefundPhoneLink(refundId: string, messageId: string, action: "link" | "unlink", actor: { id: string; name: string }) {
  for (let retry = 0; retry < 3; retry++) {
    try {
      return await prisma.$transaction(async tx => {
        const refund = await tx.refundRequest.findUnique({ where: { id: refundId }, select: { id: true } });
        const message = await tx.phoneMessage.findUnique({ where: { id: messageId }, select: { id: true } });
        if (!refund || !message) throw new RefundLinkError("Refund or call not found.", 404);
        const existing = await tx.refundPhoneLink.findUnique({ where: { refundId_messageId: { refundId, messageId } } });
        const active = action === "link";
        if ((!existing && !active) || existing?.active === active) return { active, changed: false };
        const link = existing
          ? await tx.refundPhoneLink.update({ where: { id: existing.id }, data: { active } })
          : await tx.refundPhoneLink.create({ data: { refundId, messageId, active } });
        await tx.refundPhoneLinkEvent.create({ data: { linkId: link.id, action: active ? "LINKED" : "UNLINKED", actorId: actor.id, actorName: actor.name } });
        return { active, changed: true };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && ["P2034", "P2002"].includes(err.code) && retry < 2) continue;
      throw err;
    }
  }
  throw new RefundLinkError("Association changed concurrently. Please retry.", 409);
}
