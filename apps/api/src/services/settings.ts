import { Settings } from "@kairo/shared";
import type { Settings as SettingsRow } from "@prisma/client";
import type { Kairo } from "../context.js";
import { badRequest } from "../lib/errors.js";
import { isValidTimezone } from "../lib/time.js";

export function defaultSettings(ctx: Pick<Kairo, "config">): Settings {
  return {
    displayName: ctx.config.defaultDisplayName,
    timezone: isValidTimezone(ctx.config.defaultTimezone) ? ctx.config.defaultTimezone : "UTC",
    reminderChannel: ctx.config.chat || ctx.config.mock ? "google_chat" : "app",
    morningBriefTime: "09:00",
    quietHours: "after_18_and_weekends",
    maxRemindersPerDay: 3,
    askBeforePostingInSharedSpaces: true,
  };
}

function fromRow(row: SettingsRow): Settings {
  return Settings.parse({
    displayName: row.displayName,
    timezone: row.timezone,
    reminderChannel: row.reminderChannel,
    morningBriefTime: row.morningBriefTime,
    quietHours: row.quietHours,
    maxRemindersPerDay: row.maxRemindersPerDay,
    askBeforePostingInSharedSpaces: row.askBeforePostingInSharedSpaces,
  });
}

export async function getSettings(ctx: Pick<Kairo, "prisma" | "config">): Promise<Settings> {
  const row = await ctx.prisma.settings.findUnique({ where: { id: 1 } });
  if (row) return fromRow(row);
  const defaults = defaultSettings(ctx);
  const created = await ctx.prisma.settings.upsert({ where: { id: 1 }, create: { id: 1, ...defaults }, update: {} });
  return fromRow(created);
}

export async function updateSettings(ctx: Pick<Kairo, "prisma" | "config">, next: Settings): Promise<Settings> {
  if (!isValidTimezone(next.timezone)) throw badRequest(`Unknown timezone "${next.timezone}". Use an IANA name like Asia/Kolkata.`);
  const [h, m] = next.morningBriefTime.split(":").map(Number) as [number, number];
  if (h > 23 || m > 59) throw badRequest("morningBriefTime must be a time between 00:00 and 23:59.");
  const row = await ctx.prisma.settings.upsert({ where: { id: 1 }, create: { id: 1, ...next }, update: next });
  return fromRow(row);
}
