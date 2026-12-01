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
