import { randomUUID } from "node:crypto";
import type { ChatMessage, Settings } from "@kairo/shared";
import type { Task as TaskRow } from "@prisma/client";
import type { Kairo } from "../context.js";
import { errorMessage } from "../lib/errors.js";
import { addDaysYmd, formatYmdShort, plural, ymdInTz, zonedParts, zonedToUtc } from "../lib/time.js";
import { storeMessage, toChatMessage } from "./messages.js";
import { getSettings } from "./settings.js";
import { filterView, isSnoozed, noteFor } from "./tasks.js";

export type ReminderKind = "morning_brief" | "nudge";

/** Quiet hours: after_18_and_weekends = 18:00-07:00 and all weekend; after_20 = 20:00-07:00; never = none. */
export function isQuietTime(settings: Pick<Settings, "quietHours" | "timezone">, now: Date): boolean {
  if (settings.quietHours === "never") return false;
  const p = zonedParts(now, settings.timezone);
  if (settings.quietHours === "after_18_and_weekends") {
    if (p.weekday === 0 || p.weekday === 6) return true;
    return p.hour >= 18 || p.hour < 7;
  }
  return p.hour >= 20 || p.hour < 7;
}

export function isWeekday(now: Date, tz: string): boolean {
  const wd = zonedParts(now, tz).weekday;
  return wd >= 1 && wd <= 5;
}

function taskLine(row: TaskRow, now: Date, tz: string): string {
  const label = row.source === "gmail" ? `Email ${row.ref.replace(/^From:/, "from")}: ${row.title}` : `${row.ref} ${row.title}`;
  const note = noteFor(row, now, tz);
  return `- ${label}${note ? ` (${note.charAt(0).toLowerCase()}${note.slice(1)})` : ""}`;
}

const MAX_LINES = 8;

/** One grouped message listing today's tasks. */
export function buildBrief(rows: TaskRow[], settings: Settings, now: Date): { text: string; taskIds: string[] } {
  const tz = settings.timezone;
  const today = filterView(rows, "today", now, tz);
  const hour = zonedParts(now, tz).hour;
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  if (today.length === 0) {
    return { text: `${greeting}, ${settings.displayName}. Nothing is due today. Enjoy the clear day.`, taskIds: [] };
  }
  const shown = today.slice(0, MAX_LINES);
  const lines = shown.map((r) => taskLine(r, now, tz));
  if (today.length > shown.length) lines.push(`- and ${today.length - shown.length} more in the app`);
  const example = shown.find((r) => r.source === "jira")?.ref ?? "the first one";
  return {
    text:
      `${greeting}, ${settings.displayName}. ${plural(today.length, "thing")} for today:\n` +
      `${lines.join("\n")}\n\n` +
      `Reply here in plain words, for example "${example} is done" or "move it to Thursday".`,
    taskIds: shown.map((r) => r.id),
  };
}

/** Due-today tasks not nudged yet, plus a one-time heads-up for tasks due in 2 days with no change since the brief. */
export function buildNudge(
  rows: TaskRow[],
  settings: Settings,
  now: Date,
  lastBriefAt: Date | null,
): { text: string; taskIds: string[]; dueToday: TaskRow[]; headsUp: TaskRow[] } | null {
  const tz = settings.timezone;
  const today = ymdInTz(now, tz);
  const inTwoDays = addDaysYmd(today, 2);
  const startOfToday = zonedToUtc(today, "00:00", tz);
  const changedSince = lastBriefAt ?? startOfToday;
  const active = rows.filter((r) => r.state !== "done" && !isSnoozed(r, now) && r.dueAt);
  const dueToday = active.filter((r) => ymdInTz(r.dueAt!, tz) === today && r.nudgedOn !== today);
  const headsUp = active.filter(
    (r) => ymdInTz(r.dueAt!, tz) === inTwoDays && !r.headsUpOn && r.updatedAt.getTime() <= changedSince.getTime(),
  );
  if (dueToday.length === 0 && headsUp.length === 0) return null;
  const parts: string[] = [];
  if (dueToday.length > 0) {
    parts.push(
      `Quick check-in: ${dueToday.length === 1 ? "this is" : "these are"} due today and still open:\n` +
        dueToday.map((r) => taskLine(r, now, tz)).join("\n"),
    );
  }
  if (headsUp.length > 0) {
    parts.push(
      `Heads-up for ${formatYmdShort(inTwoDays)}:\n` + headsUp.map((r) => taskLine(r, now, tz)).join("\n"),
    );
  }
  parts.push(`Reply "done", "blocked", a new date, or "snooze to 17:00".`);
  return { text: parts.join("\n\n"), taskIds: [...dueToday, ...headsUp].map((r) => r.id), dueToday, headsUp };
}

export interface RunReminderOptions {
  /** Apply weekday, quiet-hours, once-a-day and max-per-day rules (scheduler: true, manual trigger: false). */
  respectRules: boolean;
}

/** Sends one grouped reminder to Google Chat (if configured) and the in-app chat. Null when nothing was sent. */
export async function runReminder(ctx: Kairo, kind: ReminderKind, opts: RunReminderOptions): Promise<ChatMessage | null> {
  const settings = await getSettings(ctx);
  const now = ctx.now();
  const tz = settings.timezone;
  const day = ymdInTz(now, tz);

  if (opts.respectRules) {
    if (isQuietTime(settings, now)) return null;
    if (kind === "morning_brief" && !isWeekday(now, tz)) return null;
    const todays = await ctx.prisma.reminderLog.findMany({ where: { day } });
    if (todays.length >= settings.maxRemindersPerDay) return null;
    if (kind === "morning_brief" && todays.some((r) => r.kind === "morning_brief")) return null;
  }

  const rows = await ctx.prisma.task.findMany();
  let text: string;
  let taskIds: string[];
  if (kind === "morning_brief") {
    ({ text, taskIds } = buildBrief(rows, settings, now));
  } else {
    const lastBrief = await ctx.prisma.reminderLog.findFirst({ where: { day, kind: "morning_brief" }, orderBy: { sentAt: "desc" } });
    const nudge = buildNudge(rows, settings, now, lastBrief?.sentAt ?? null);
    if (!nudge) return null;
    text = nudge.text;
    taskIds = nudge.taskIds;
    for (const r of nudge.dueToday) await ctx.prisma.task.update({ where: { id: r.id }, data: { nudgedOn: day } });
    for (const r of nudge.headsUp) await ctx.prisma.task.update({ where: { id: r.id }, data: { headsUpOn: day } });
  }

  let channel: ChatMessage["channel"] = "app";
  let externalName: string | null = null;
  const chat = ctx.connectors.chat;
  if (settings.reminderChannel === "google_chat" && (await ctx.connectors.isEnabled("google_chat")) && (await chat.canSend())) {
    try {
      externalName = (await chat.send(text)).name;
      channel = "google_chat";
    } catch (err) {
      ctx.log.warn(`Reminder could not be posted to Google Chat, kept in the app: ${errorMessage(err)}`);
    }
  }

  const row = await storeMessage(ctx, { role: "kairo", kind, text, channel, taskIds, externalName, at: now });
  await ctx.prisma.reminderLog.create({ data: { id: randomUUID(), kind, day, sentAt: now, taskIds: JSON.stringify(taskIds) } });
  return toChatMessage(row);
}
