# Financial calculation audit — December 2, 2026

## Reporting rules

| Measure | Equation and date basis |
| --- | --- |
| Gross receipts | Recorded coin + vending + other receipts + posted FasCard settlements + WDF/linen payments − service refunds. Service payments use receipt date, including partial payments. |
| Card revenue | Posted FasCard settlements + manually entered CARD receipts. WDF/linen remain in their service category regardless of payment method. |
| Net profit shown | Gross receipts − Expenses − Utilities. Completed maintenance costs generate one linked Repairs expense; never subtract maintenance again. This is the app's recorded operating result, not a tax return or a full accounting statement. |
| Cash on Hand | Vending collections + coin-changer cash + cash WDF/linen payments − cash service refunds − recorded cash withdrawals/deposits. Washer/dryer quarters and card receipts do not go into this safe calculation. |
| Cash deposited | Cash movement only; does not create or reduce revenue. Existing withdrawal history can include nonbank withdrawals. |
| Day/period total | Sum eligible underlying receipts exactly once. Coin-changer cash and machine-start reference records are excluded. Pending FasCard deposits remain visible but do not enter revenue. |
| Average entry | Eligible receipt total ÷ eligible underlying receipt count; not average per grouped day. |
| Comparison | (Current − previous) ÷ previous × 100 when previous is nonzero. No percentage is presented for a zero baseline. Negative baselines need interpretation. |
| Utility period | Billing-period end date; no proration. Expenses use their recorded expense date. |
| Estimated turns | (Attributed washer receipts + estimated FasCard washer receipts) ÷ assumed vend price ÷ (current active washers × calendar operating days). Each posted FasCard receipt uses the store's preceding 30 completed Eastern calendar days of attributed coin washer/dryer revenue; unallocated receipts are excluded. |
| Estimated fixed/utility cost per load | Prior month's recurring expenses and utility bills ÷ projected selected-month washer turns. Excludes one-off repairs, labor, consumables and other costs unless represented in those included categories. It is not full cost per load. |

Money aggregation uses integer cents. Rate/weight calculations retain their defined precision and round at the charge boundary. Reports, dashboard, exports, revenue entries, and Alfred receive WDF/linen payments from the original payment records, without copying them into another ledger. Voided payments are excluded. Refunds are negative on their own receipt dates; cancellation does not erase historical payments and refunds.

## Corrections covered by this change

- Reports now includes posted FasCard deposits in gross/card revenue, net result, comparisons and charts. FasCard amounts are green on Revenue.
- Service receipts now flow into Finance, dashboard, exports, Alfred, and the safe for CASH payments/refunds.
- Collection subtotal excludes coin-changer cash so expanding a day does not inflate revenue.
- Alfred no longer subtracts maintenance twice; future completed maintenance costs create a linked expense, and edits/deletions synchronize both sides transactionally.
- Eastern calendar boundaries apply to reporting, Alfred receipt filters, export ranges and operating-day calculations, including daylight saving. Older date-only invoices saved at UTC midnight retain their printed date.
- Alfred utilities now use billing-period end, matching Reports. Selected report month also controls the turns/cost estimates.
- Operating days begin at the configured opening date and include the current calendar day, rather than counting elapsed 24-hour blocks.
- Recurring schedules retain their original month-end/leap-day anchor (Jan 31 → Feb 28 → Mar 31).
- Duplicate vending machines within a single collection submission are rejected. Safe withdrawals cannot exceed the available balance by one cent.

## Verification and remaining data boundaries

Regression tests cover period/chart reconciliation, pending exclusion, machine-report exclusion, refunds, cent sums, Eastern month/day boundaries, DST, opening-day denominators, recurring anchors, linked repair idempotency and service-payment inclusion. Integration tests use a disposable PostgreSQL database, never production.

`scripts/finance-audit.cjs` is read-only. At deployment it emits integer-cent gross, expense, utility, net, safe, card and service totals plus historical unlinked repair candidates. It does not guess that two records with equal dollar amounts are duplicates or modify historical costs.

The following cannot be certified from arithmetic alone:

- Whether every receipt, cash withdrawal, refund, expense and utility bill was entered, dated and classified correctly; bank reconciliation stays in QuickBooks.
- Whether historical maintenance costs already have separately entered Expenses. Equal amounts alone are insufficient evidence. Unlinked historical repairs require review before backfilling to avoid duplication.
- Manual CARD entries may duplicate bank settlements if someone entered the same receipt twice. Machine-start reference entries are excluded automatically, but unrelated manual entries lack a settlement identifier.
- Service tax activation now adds county tax on new WDF and linen invoices; net service revenue excludes recorded tax, while physical cash and invoice balances include it. Legacy invoices remain unchanged and require review. See sales-tax-worksheet.md.
- Turns use collection timing, average configured prices and today's active machine roster. Actual cycle mix and historical active-machine counts are unavailable. FasCard allocations use historical coin proportions, rounded per deposit with the remainder assigned to dryers; no additional revenue records are written. Both coin categories must have positive receipts or the settlement remains unallocated. Historical edits may change estimates. These are estimates, not verified cycle counts.
- Cost/load is a limited fixed/utility estimate; net profit reflects recorded expenses and utilities, not missing costs, depreciation or tax adjustments.
- A void removes an erroneous payment from historical totals. A real refund must be recorded as a refund, not as a void. A cash refund after banking the cash can make the safe negative and requires a real-world cash-source correction, not clamping the number to zero.

## Maintenance workflow

Record a completed repair and its actual cost once in Maintenance. It creates/updates `maintenance-<record id>` in Expenses. Reports and Alfred deduct that Expense once. Do not create an additional manual Expense for that same repair. Deleting the linked Expense clears the maintenance cost; deleting the maintenance record removes its linked Expense. Older unlinked records are reported for review rather than automatically backfilled.
