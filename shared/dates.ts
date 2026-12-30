import { SOON_DAYS } from "./types.ts";

const DAY = 86_400_000;
const iso = (at: number) => new Date(at).toISOString().slice(0, 10);

/** Today's date in the clinic's time zone. */
export const localDate = (at: number, timeZone: string) => new Intl.DateTimeFormat("en-CA", { timeZone, dateStyle: "short" }).format(at);
export const addDays = (date: string, days: number) => iso(Date.parse(date) + days * DAY);

/** Adds calendar months. 31 January plus one month is the last day of February. */
export function addMonths(date: string, months: number): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const lastDay = new Date(Date.UTC(y, m + months, 0)).getUTCDate();
  return iso(Date.UTC(y, m - 1 + months, Math.min(d, lastDay)));
}

export type DueState = "ok" | "soon" | "overdue";
export const dueState = (dueOn: string, today: string): DueState =>
  dueOn < today ? "overdue" : dueOn <= addDays(today, SOON_DAYS) ? "soon" : "ok";
