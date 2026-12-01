// The November 30 evening import used the server's December 1 UTC date.
const { PrismaClient } = require("@prisma/client");
const db = new PrismaClient();
async function correctBatch() {
  await db.$transaction(["24.50", "3.75", "25.75"].map(amount => db.cardDeposit.updateMany({
    where: {
      amount, postedDate: null, observedDate: new Date("2026-12-01T12:00:00Z"),
      dedupeKey: "pending:2026-12-01:" + amount,
      createdAt: { gte: new Date("2026-12-01T00:00:00Z"), lt: new Date("2026-12-01T05:00:00Z") },
    },
    data: { observedDate: new Date("2026-11-30T12:00:00Z"), dedupeKey: "pending:2026-11-30:" + amount },
  }))).then(results => console.log("Corrected pending observations:", results.reduce((sum, row) => sum + row.count, 0)));
}
correctBatch().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => db.$disconnect());
