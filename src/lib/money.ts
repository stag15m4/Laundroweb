// Stored currency amounts have two decimal places. Sum integer cents so
// repeated additions and subtotal regrouping produce the same dollar total.
export function moneySum(values: Iterable<number | string>): number {
  let cents = 0;
  for (const value of values) {
    const amount = Number(value);
    if (!Number.isFinite(amount)) throw new Error("Invalid currency amount");
    cents += Math.round(amount * 100);
  }
  if (!Number.isSafeInteger(cents)) throw new Error("Currency total exceeds supported precision");
  return cents / 100;
}
