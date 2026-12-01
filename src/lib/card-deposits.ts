import { businessDay } from "./business-calendar";
import { Prisma } from "@prisma/client";
import { isBusinessDate } from "@/lib/fascardReportPeriods";

export class DepositError extends Error {
  constructor(message: string, public status = 400, public candidates?: { id: string; name: string }[]) { super(message); }
}

export type DepositInput = { date: string; amount: string; pending: boolean; reference: string | null; notes: string | null; pendingId: string | null };
export const depositDate = (day: string) => new Date(`${day}T12:00:00.000Z`);
export const depositKey = (d: DepositInput) => d.reference ? `ref:${d.reference}` : `${d.pending ? "pending" : "posted"}:${d.date}:${d.amount}`;

export function parseDeposits(body: unknown): DepositInput[] {
  if (!body || typeof body !== "object" || !("deposits" in body) || !Array.isArray(body.deposits) || !body.deposits.length || body.deposits.length > 100) throw new DepositError("Send 1–100 deposits in a deposits array.");
  const result = body.deposits.map((raw: unknown): DepositInput => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new DepositError("Each deposit must be an object.");
    const d = raw as Record<string, unknown>;
    if (!isBusinessDate(d.date)) throw new DepositError("Use a valid date (YYYY-MM-DD); pending dates are observation dates.");
    if (typeof d.amount !== "number" && typeof d.amount !== "string") throw new DepositError("Enter a positive dollar amount.");
    const amount = String(d.amount);
    if (!/^\d{1,8}(\.\d{1,2})?$/.test(amount) || Number(amount) <= 0) throw new DepositError("Enter a positive dollar amount with at most two decimals.");
    if (d.pending !== undefined && typeof d.pending !== "boolean") throw new DepositError("Pending must be true or false.");
    const optional = (v: unknown, field: string, max: number) => {
      if (v == null || v === "") return null;
      if (typeof v !== "string" || !v.trim() || v.length > max) throw new DepositError(`Invalid ${field}.`);
      return v.trim();
    };
    if (d.pending && d.date > businessDay()) throw new DepositError("Pending observation dates cannot be later than today in North Carolina (" + businessDay() + ").");
    const pendingId = optional(d.pendingId, "pending ID", 128);
    if (pendingId && d.pending) throw new DepositError("Only a posted deposit can reconcile a pending deposit.");
    return { date: d.date, amount: Number(amount).toFixed(2), pending: d.pending === true, reference: optional(d.reference, "bank reference", 200), notes: optional(d.notes, "notes", 1000), pendingId };
  });
  if (new Set(result.map(depositKey)).size !== result.length || new Set(result.filter(d => d.pendingId).map(d => d.pendingId)).size !== result.filter(d => d.pendingId).length) throw new DepositError("Duplicate deposits in this batch. Use distinct bank references for legitimate identical deposits.", 409);
  for (const [i, d] of result.entries()) {
    if (result.slice(0, i).some(other => other.amount === d.amount && (!d.reference || !other.reference || d.reference === other.reference) && (d.pending || other.pending || d.date === other.date))) throw new DepositError("Potential duplicate deposits in this batch. Verify the bank references before importing.", 409);
  }
  return result;
}

export function depositSummary(deposits: DepositInput[]): string {
  return `Record ${deposits.length} FasCard deposits: ${deposits.map(d => `$${d.amount} ${d.pending ? "pending as of" : "posted"} ${d.date}${d.pendingId ? " (reconcile pending deposit)" : ""}${d.reference ? `, reference ${d.reference}` : ""}${d.notes ? `, notes: ${d.notes}` : ""}`).join("; ")}. No coin collections or machine-start sales will change.`;
}

type Db = Pick<Prisma.TransactionClient, "cardDeposit">;
export async function checkDeposits(db: Db, deposits: DepositInput[]) {
  for (const d of deposits) {
    const existing = await db.cardDeposit.findUnique({ where: { dedupeKey: depositKey(d) } });
    if (existing && existing.id !== d.pendingId) throw new DepositError(`A deposit of $${d.amount} is already recorded for ${d.date} or this bank reference.`, 409);
    if (!d.pending) {
      const sameDay = await db.cardDeposit.findMany({ where: { postedDate: depositDate(d.date), amount: d.amount } });
      if (sameDay.some(m => !d.reference || !m.reference || m.reference === d.reference)) throw new DepositError("A matching deposit is already recorded on this date. Verify it before importing.", 409);
    }
    if (d.pendingId) {
      const pending = await db.cardDeposit.findUnique({ where: { id: d.pendingId } });
      if (!pending || pending.postedDate || Number(pending.amount) !== Number(d.amount) || depositDate(d.date) < pending.observedDate || (pending.reference && d.reference !== pending.reference)) throw new DepositError("The selected pending deposit no longer matches; reload the ledger and propose again.", 409);
    } else if (!d.pending) {
      const candidates = await db.cardDeposit.findMany({ where: { postedDate: null, amount: d.amount, observedDate: { lte: depositDate(d.date) } } });
      if (candidates.length) throw new DepositError("A matching pending deposit exists. Select the pending record to reconcile instead of adding it twice.", 409, candidates.map(c => ({ id: c.id, name: `$${c.amount} pending as of ${c.observedDate.toISOString().slice(0, 10)}` })));
    } else {
      const matches = await db.cardDeposit.findMany({ where: { amount: d.amount, OR: [{ postedDate: null }, { postedDate: { gte: depositDate(d.date) } }] } });
      if (matches.some(m => !d.reference || !m.reference || m.reference === d.reference)) throw new DepositError("A matching pending or posted deposit already exists. Review the ledger before adding it.", 409);
    }
  }
}

export async function writeDeposits(db: Db, deposits: DepositInput[]) {
  await checkDeposits(db, deposits);
  return Promise.all(deposits.map(d => {
    const data = { amount: d.amount, postedDate: d.pending ? null : depositDate(d.date), reference: d.reference, notes: d.notes, dedupeKey: depositKey(d) };
    return d.pendingId ? db.cardDeposit.update({ where: { id: d.pendingId }, data: { ...data, notes: d.notes ?? undefined } }) : db.cardDeposit.create({ data: { ...data, observedDate: depositDate(d.date) } });
  }));
}

export async function listDeposits(db: Db, from: string | null, to: string | null) {
  if ((from && !isBusinessDate(from)) || (to && !isBusinessDate(to)) || (from && to && from > to)) throw new DepositError("Choose a valid date range (YYYY-MM-DD).");
  const range = { ...(from ? { gte: depositDate(from) } : {}), ...(to ? { lte: depositDate(to) } : {}) };
  const records = await db.cardDeposit.findMany({ where: from || to ? { OR: [{ postedDate: range }, { postedDate: null, observedDate: range }] } : undefined, orderBy: { observedDate: "desc" } });
  const deposits = records.map(r => ({ ...r, amount: Number(r.amount) }));
  const sum = (pending: boolean) => deposits.filter(d => (d.postedDate === null) === pending).reduce((s, d) => s + Math.round(d.amount * 100), 0) / 100;
  return { deposits, postedTotal: sum(false), pendingTotal: sum(true) };
}
