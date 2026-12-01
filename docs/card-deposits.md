# FasCard bank deposits

The revenue dashboard's separate bank-deposit ledger tracks actual merchant settlements. It is not included in the machine-start revenue ledger, cash on hand, or turns-per-day calculations. The combined collections card sums physical coin entries and posted bank deposits only. Use the existing Expenses workflow for separately billed card-processing fees; do not deduct estimated fees from deposits.

Alfred uses GET `/api/alfred/card-deposits?from=YYYY-MM-DD&to=YYYY-MM-DD` for individual deposits and posted/pending totals. POST to the same path proposes a batch of up to 100 deposits, then confirms with only `confirmationToken` after the human approves the exact summary. Example proposal:

```json
{"deposits":[{"date":"2026-01-12","amount":7.50,"pending":false,"reference":"optional-bank-id"}]}
```

For pending transactions, use the observation date and `pending:true` (do not invent a posting date). When posted, list the ledger and propose the actual posting date, amount, reference if known, and `pendingId` of the matching record. Never add the pending transaction a second time. Ambiguous matches must be reviewed by the human. Prefer immutable bank transaction IDs as references; without them same-date/amount imports are conservatively treated as possible duplicates. Import only FasCard merchant-service credits, not transfers, unrelated credits, cash deposits, or debits. When importing from images or a CSV via Alfred, present the exact proposed rows and wait for confirmation. Existing income-report data remains unchanged.
