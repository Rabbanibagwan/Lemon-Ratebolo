/** Shared date helpers. Lemon Mandi business days use Asia/Kolkata, not UTC or device TZ. */

export const IST_TIME_ZONE = "Asia/Kolkata";

/** Asia/Kolkata is a fixed UTC+05:30 offset with no daylight saving. */
const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;

/** Current calendar day in Asia/Kolkata as YYYY-MM-DD. */
export function todayISO(now: Date = new Date()): string {
  return new Date(now.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

export function toISODate(d: Date): string {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

export function parseISODate(s: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((s || "").trim());
  if (!m) return startOfDay(todayDate());
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

export function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

/** Local Date object for the current Asia/Kolkata calendar day. */
export function todayDate(now: Date = new Date()): Date {
  return parseISODate(todayISO(now));
}

export function sameDay(a: Date, b: Date): boolean {
  return toISODate(a) === toISODate(b);
}

export function isToday(d: Date): boolean {
  return toISODate(d) === todayISO();
}

export function formatDisplayDate(d: Date): string {
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

export function formatMonthYear(d: Date): string {
  return d.toLocaleDateString("en-IN", { month: "long", year: "numeric" });
}

export const WORKING_DATE_KEY = "lm.working.date";
