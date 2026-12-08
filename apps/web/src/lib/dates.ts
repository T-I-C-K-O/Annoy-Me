/** Date helpers. All "day" comparisons happen in the user's timezone (Settings.timezone). */

export type DueCategory = "overdue" | "today" | "later";

/** Returns the timezone if the runtime knows it, otherwise undefined (browser default). */
export function safeTimeZone(timeZone: string | undefined): string | undefined {
  if (!timeZone) return undefined;
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone });
    return timeZone;
  } catch {
    return undefined;
  }
}

/** Calendar day as YYYY-MM-DD in the given timezone. */
export function dayKey(date: Date, timeZone?: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: safeTimeZone(timeZone),
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

/** Overdue = due on an earlier day; today = due today; later = due on a later day. Compared by calendar day. */
export function dueCategory(dueAt: string, now: Date = new Date(), timeZone?: string): DueCategory {
  const due = dayKey(new Date(dueAt), timeZone);
  const today = dayKey(now, timeZone);
  if (due < today) return "overdue";
  if (due === today) return "today";
  return "later";
}

/** "Thu 10 Dec" */
export function shortDate(iso: string, timeZone?: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: safeTimeZone(timeZone),
    weekday: "short",
    day: "numeric",
    month: "short",
  }).format(new Date(iso));
}

/** "Tuesday, 8 December" */
export function longDate(date: Date, timeZone?: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: safeTimeZone(timeZone),
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(date);
}

/** "14:05" */
export function timeOfDay(iso: string, timeZone?: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: safeTimeZone(timeZone),
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(iso));
}

/** "Today, 14:05" / "Mon 7 Dec, 14:05" */
export function dateTime(iso: string, now: Date = new Date(), timeZone?: string): string {
  const sameDay = dayKey(new Date(iso), timeZone) === dayKey(now, timeZone);
  return `${sameDay ? "Today" : shortDate(iso, timeZone)}, ${timeOfDay(iso, timeZone)}`;
}

export function greeting(now: Date = new Date(), timeZone?: string): string {
  const hour = Number(
    new Intl.DateTimeFormat("en-GB", { timeZone: safeTimeZone(timeZone), hour: "numeric", hourCycle: "h23" }).format(now),
  );
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

export function dueLabel(dueAt: string, category: DueCategory, timeZone?: string): string {
  if (category === "today") return "Today";
  if (category === "overdue") return `Overdue, ${shortDate(dueAt, timeZone)}`;
  return shortDate(dueAt, timeZone);
}
