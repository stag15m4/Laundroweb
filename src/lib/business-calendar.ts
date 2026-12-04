import { trafficDayStart } from "./traffic-activity";

export const businessZone = "America/New_York";
const calendar = new Intl.DateTimeFormat("en-CA", {
  timeZone: businessZone, year: "numeric", month: "2-digit", day: "2-digit",
});

export function businessDay(value: Date | string = new Date()) {
  return calendar.format(new Date(value));
}

export function businessMonthRange(now: Date) {
  const [year, month] = businessDay(now).split("-").map(Number);
  const first = (monthIndex: number) => trafficDayStart(new Date(Date.UTC(year, monthIndex, 1, 12)));
  return { gte: first(month - 1), lt: first(month) };
}

export type RevenueAveragePeriod = "week" | "month" | "quarter" | "year";

/** Calendar period to date, including today but excluding pre-opening days. */
export function revenueAverageRange(period: RevenueAveragePeriod, now: Date, opened: Date | null = null) {
  const today = businessDay(now);
  const [year, month, day] = today.split("-").map(Number);
  const utc = new Date(Date.UTC(year, month - 1, day));
  // Weeks begin Sunday, matching the Reports page.
  const periodStart = period === "week" ? new Date(Date.UTC(year, month - 1, day - utc.getUTCDay()))
    : new Date(Date.UTC(year, period === "year" ? 0 : period === "quarter" ? Math.floor((month - 1) / 3) * 3 : month - 1, 1));
  const first = periodStart.toISOString().slice(0, 10);
  const start = opened && businessDay(opened) > first ? businessDay(opened) : first;
  const end = nextBusinessDay(today);
  const days = Math.max(0, Math.round((Date.parse(end) - Date.parse(start)) / 86400000));
  return { range: { gte: businessDayStart(start), lt: businessDayStart(end) }, days };
}

export function businessDayStart(day: string): Date {
  return trafficDayStart(new Date(day + "T12:00:00Z"));
}

export function nextBusinessDay(day: string): string {
  const date = new Date(day + "T12:00:00Z");
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}
