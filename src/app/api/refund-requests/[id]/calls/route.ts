import { prisma } from "@/lib/prisma";
import { phoneUser, denied } from "@/lib/phone/access";
import { outboundOriginAllowed } from "@/lib/phone/origin";
import { phoneAliases, linkedCallSelect, setRefundPhoneLink, RefundLinkError } from "@/lib/phone/refund-links";
import type { Prisma } from "@prisma/client";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
export async function GET(request: Request, context: Context) {
  const user = await phoneUser();
  if (!user) return denied();
  const { id } = await context.params;
  const refund = await prisma.refundRequest.findUnique({ where: { id }, select: { customerPhone: true, customerName: true } });
  if (!refund) return json({ message: "Refund not found." }, 404);
  const query = new URL(request.url).searchParams;
  const search = query.get("search")?.trim() || "";
  const selected = query.get("message") || "";
  if (search.length > 120 || selected.length > 100) return json({ message: "Search is too long." }, 400);
  const links = await prisma.refundPhoneLink.findMany({ where: { refundId: id },
    orderBy: { id: "asc" },
    include: { message: { select: linkedCallSelect }, events: { orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { id: true, action: true, actorName: true, createdAt: true } } } });
  if (user.role !== "OWNER") return json({ links, candidates: [], selected: null });
  const aliases = phoneAliases(search || refund.customerPhone);
  const name = (search && !aliases.length ? search : !search ? refund.customerName : "").trim();
  const criteria: Prisma.PhoneMessageWhereInput[] = [];
  if (aliases.length) criteria.push({ caller: { in: aliases } });
  if (name) criteria.push({ customerName: { equals: name, mode: "insensitive" } });
  const alreadyLinked = links.filter(l => l.active).map(l => l.messageId);
  const candidateSelect = { id: true, caller: true, customerName: true, createdAt: true, englishSummary: true, status: true } as const;
  const [candidates, preselected] = await Promise.all([
    criteria.length ? prisma.phoneMessage.findMany({ where: { OR: criteria, id: { notIn: alreadyLinked } },
      take: 51, orderBy: [{ createdAt: "desc" }, { id: "desc" }], select: candidateSelect }) : [],
    selected ? prisma.phoneMessage.findUnique({ where: { id: selected }, select: candidateSelect }) : null,
  ]);
  return json({ links, candidates: candidates.slice(0, 50), more: candidates.length > 50, selected: preselected });
}

export async function POST(request: Request, context: Context) {
  const user = await phoneUser(true);
  if (!user) return denied();
  if (!outboundOriginAllowed(request)) return json({ message: "Open Laundroweb to manage call associations." }, 403);
  const { id } = await context.params;
  const body = await request.json().catch(() => null);
  if (!body || typeof body.messageId !== "string" || !body.messageId || body.messageId.length > 100 || !["link", "unlink"].includes(body.action))
    return json({ message: "Select a call and a link action." }, 400);
  try { return json(await setRefundPhoneLink(id, body.messageId, body.action, user)); }
  catch (err) {
    return json({ message: err instanceof RefundLinkError ? err.message : "Could not update the association. Try again." }, err instanceof RefundLinkError ? err.status : 500);
  }
}
