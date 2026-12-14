// Read-only production arithmetic cross-check, emitted at deployment.
const { PrismaClient } = require("@prisma/client");
const db = new PrismaClient();
const cents = value => Math.round(Number(value ?? 0) * 100);
async function audit() {
  const [revenue, cards, expenses, utilities, maintenance, cash, changer, payments] = await Promise.all([
    db.revenueEntry.findMany(), db.cardDeposit.findMany(), db.expense.findMany(), db.utilityBill.findMany(),
    db.maintenanceLog.findMany({ where: { cost: { gt: 0 } } }),
    db.cashDeposit.findMany(), db.coinChangerLog.findMany(),
    db.wdfPayment.findMany({ where: { voidedAt: null } }),
  ]);
  const receipts = revenue.filter(r => !/^fascard-(daily|period)-/.test(r.id));
  const sum = (rows, field) => rows.reduce((total, row) => total + cents(row[field]), 0);
  const posted = cards.filter(c => c.postedDate);
  const gross = sum(receipts, "amount") + sum(posted, "amount") + payments.reduce((n, p) => n + p.amountCents - p.salesTaxCents, 0);
  const safe = sum(receipts.filter(r => r.source === "VENDING"), "amount") + sum(changer, "amount")
    + payments.filter(p => p.method === "CASH").reduce((n, p) => n + p.amountCents, 0) - sum(cash, "amount");
  const legacyRepairs = maintenance.filter(m => m.status === "COMPLETED" && !expenses.some(e => e.id === "maintenance-" + m.id)).map(m => ({
    id: m.id, date: m.date.toISOString(), cost: Number(m.cost),
    possibleExpenses: expenses.filter(e => cents(e.amount) === cents(m.cost)).map(e => ({ id: e.id, date: e.date.toISOString() })),
  }));
  console.log("FINANCE_AUDIT", JSON.stringify({ grossCents: gross, expenseCents: sum(expenses, "amount"),
    utilityCents: sum(utilities, "cost"), netCents: gross - sum(expenses, "amount") - sum(utilities, "cost"),
    safeCents: safe, postedCardCents: sum(posted, "amount"), pendingCardCents: sum(cards.filter(c => !c.postedDate), "amount"),
    serviceCents: payments.reduce((n, p) => n + p.amountCents - p.salesTaxCents, 0), serviceCollectedTaxCents: payments.reduce((n,p) => n + p.salesTaxCents, 0), legacyRepairs }));
}
audit().catch(error => { console.error("FINANCE_AUDIT_FAILED", error.message); }).finally(() => db.$disconnect());
