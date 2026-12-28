import { businessDay } from "./business-calendar";

// Older date-input writes stored midnight UTC. Those represent the printed
// invoice date. Other records carry an instant and use the Eastern calendar.
export function invoiceDay(value: Date | string) {
  const iso = new Date(value).toISOString();
  return iso.endsWith("T00:00:00.000Z") ? iso.slice(0, 10) : businessDay(value);
}

export function invoiceRangeWhere(field: "date" | "billingPeriodEnd" | "dueDate", start: Date, end: Date) {
  const firstMidnight = new Date(businessDay(start) + "T00:00:00Z");
  const lastMidnight = new Date(businessDay(end) + "T00:00:00Z");
  return { OR: [
    { [field]: { gte: start, lt: end, not: lastMidnight } },
    { [field]: firstMidnight },
  ] };
}

export function invoiceFilter(field: "date" | "billingPeriodEnd", range?: { gte?: Date; lt?: Date; lte?: Date }) {
  if (!range) return {};
  if (range.gte && range.lt) return invoiceRangeWhere(field, range.gte, range.lt);
  if (range.gte) return { OR: [{ [field]: range }, { [field]: new Date(businessDay(range.gte) + "T00:00:00Z") }] };
  if (range.lt) return { [field]: { ...range, not: new Date(businessDay(range.lt) + "T00:00:00Z") } };
  return { [field]: range };
}

/** Financial reports budget bills when due, not when the service was used.
 * Keep undated legacy bills in their service-end period rather than dropping them. */
export function utilityReportingDate<T extends Date | string>(bill: { dueDate?: T | null; billingPeriodEnd: T }): T {
  return bill.dueDate ?? bill.billingPeriodEnd;
}

/** Server-side equivalent of utilityReportingDate + invoiceInRange. */
export function utilityReportingRangeWhere(start: Date, end: Date) {
  return {
    OR: [
      invoiceRangeWhere("dueDate", start, end),
      { AND: [{ dueDate: null }, invoiceRangeWhere("billingPeriodEnd", start, end)] },
    ],
  };
}
