import { Task, TasksResponse, type SourceId, type TaskState, type TaskView } from "@kairo/shared";
import type { Prisma, Task as TaskRow } from "@prisma/client";
import type { RemoteTask } from "../connectors/types.js";
import type { Kairo } from "../context.js";
import { errorMessage } from "../lib/errors.js";
import { addDaysYmd, diffDaysYmd, formatYmdShort, hhmmInTz, plural, ymdInTz, zonedToUtc } from "../lib/time.js";
import type { ParserTask } from "../parser/index.js";
import { getSettings } from "./settings.js";

const LAST_SYNC_KEY = "lastSyncedAt";

export function isSnoozed(row: TaskRow, now: Date): boolean {
  return Boolean(row.snoozedUntil && row.snoozedUntil.getTime() > now.getTime());
}

function senderOf(row: TaskRow): string | null {
  if (row.source !== "gmail") return null;
  try {
    const meta = row.meta ? (JSON.parse(row.meta) as { fromName?: string }) : {};
    return meta.fromName ?? row.ref.replace(/^From:\s*/i, "");
  } catch {
    return row.ref.replace(/^From:\s*/i, "");
  }
}

/** Why the task is on the list, computed for "now" in the user's timezone. */
export function noteFor(row: TaskRow, now: Date, tz: string): string | null {
  const today = ymdInTz(now, tz);
  if (row.state === "done") return row.localNote && /archived|no longer/i.test(row.localNote) ? row.localNote : null;
  if (isSnoozed(row, now)) {
    const until = row.snoozedUntil!;
    const day = ymdInTz(until, tz);
    return `Snoozed until ${day === today ? "" : `${formatYmdShort(day)} `}${hhmmInTz(until, tz)}`;
  }
  if (row.state === "blocked" && row.localNote) return row.localNote;
  if (row.dueAt) {
    const late = diffDaysYmd(ymdInTz(row.dueAt, tz), today);
    if (late > 0) return `Overdue by ${plural(late, "day")}`;
    if (late === 0) return "Due today";
  }
  if (row.localNote) return row.localNote;
  if (row.source === "gmail" && row.sourceUpdatedAt) {
    const days = diffDaysYmd(ymdInTz(row.sourceUpdatedAt, tz), today);
    return days <= 0 ? "Waiting for your reply since today" : `Waiting for your reply for ${plural(days, "day")}`;
  }
  if (row.sourceUpdatedAt) {
    const days = diffDaysYmd(ymdInTz(row.sourceUpdatedAt, tz), today);
    if (days >= 3) return `No update for ${days} days`;
  }
  if (row.dueAt) {
    const until = diffDaysYmd(today, ymdInTz(row.dueAt, tz));
    if (until <= 2) return `Due ${formatYmdShort(ymdInTz(row.dueAt, tz))}`;
  }
  if (row.state === "waiting" && row.sourceStatus) return row.sourceStatus;
  return null;
}

export function toApiTask(row: TaskRow, now: Date, tz: string): Task {
  return Task.parse({
    id: row.id,
    source: row.source,
    externalId: row.externalId,
    ref: row.ref,
    title: row.title,
    url: row.url,
    state: row.state,
    sourceStatus: row.sourceStatus,
    dueAt: row.dueAt ? row.dueAt.toISOString() : null,
    note: noteFor(row, now, tz),
    snoozedUntil: row.snoozedUntil ? row.snoozedUntil.toISOString() : null,
    updatedAt: row.updatedAt.toISOString(),
  });
}

function byDue(a: TaskRow, b: TaskRow): number {
  const ad = a.dueAt?.getTime() ?? Number.POSITIVE_INFINITY;
  const bd = b.dueAt?.getTime() ?? Number.POSITIVE_INFINITY;
  if (ad !== bd) return ad - bd;
  return (a.sourceUpdatedAt?.getTime() ?? 0) - (b.sourceUpdatedAt?.getTime() ?? 0);
}

/** Filters rows for a view. "today" is a subset of "week". */
export function filterView(rows: TaskRow[], view: TaskView, now: Date, tz: string): TaskRow[] {
  const today = ymdInTz(now, tz);
  const endOfToday = zonedToUtc(addDaysYmd(today, 1), "00:00", tz).getTime();
  const endOfWeek = zonedToUtc(addDaysYmd(today, 7), "00:00", tz).getTime();
  const active = rows.filter((r) => r.state !== "done" && !isSnoozed(r, now));
  switch (view) {
    case "today":
      return active.filter((r) => r.state !== "waiting" && (!r.dueAt || r.dueAt.getTime() < endOfToday)).sort(byDue);
    case "week":
      return active.filter((r) => !r.dueAt || r.dueAt.getTime() < endOfWeek).sort(byDue);
    case "waiting":
      return rows
        .filter((r) => r.state !== "done" && (r.state === "waiting" || r.state === "blocked" || isSnoozed(r, now)))
        .sort(byDue);
    case "done":
      return rows
        .filter((r) => r.state === "done")
        .sort((a, b) => (b.completedAt ?? b.updatedAt).getTime() - (a.completedAt ?? a.updatedAt).getTime())
        .slice(0, 50);
  }
}

export async function getTasksResponse(ctx: Kairo, view: TaskView): Promise<TasksResponse> {
  const settings = await getSettings(ctx);
  const tz = settings.timezone;
  const now = ctx.now();
  const rows = await ctx.prisma.task.findMany();
  const today = ymdInTz(now, tz);
  const open = rows.filter((r) => r.state !== "done");
  const weekAgo = new Date(now.getTime() - 7 * 86_400_000);
  const syncedThisWeek = await ctx.prisma.appliedAction.count({
    where: { result: "applied", source: { not: "kairo" }, undoneAt: null, createdAt: { gte: weekAgo } },
  });
  const lastSync = await ctx.prisma.meta.findUnique({ where: { key: LAST_SYNC_KEY } });
  return TasksResponse.parse({
    tasks: filterView(rows, view, now, tz).map((r) => toApiTask(r, now, tz)),
    summary: {
      dueToday: open.filter((r) => r.dueAt && ymdInTz(r.dueAt, tz) === today).length,
      overdue: open.filter((r) => r.dueAt && ymdInTz(r.dueAt, tz) < today).length,
      fromMessages: open.filter((r) => r.source === "gmail" || r.source === "google_chat").length,
      syncedThisWeek,
    },
    lastSyncedAt: lastSync?.value ?? null,
  });
}

/** Open tasks in the shape the update parser sees. */
export async function parserTasks(ctx: Kairo, tz: string): Promise<ParserTask[]> {
  const rows = await ctx.prisma.task.findMany({ where: { state: { not: "done" } } });
  return rows.sort(byDue).map((r) => ({
    id: r.id,
    source: r.source as SourceId,
    ref: r.ref,
    title: r.title,
    state: r.state as TaskState,
    due: r.dueAt ? ymdInTz(r.dueAt, tz) : null,
    from: senderOf(r),
  }));
}

function mergeRemote(remote: RemoteTask, existing: TaskRow | undefined, now: Date): Prisma.TaskCreateInput {
  const keepLocalState = existing && remote.source === "gmail" && (existing.state === "blocked" || existing.state === "waiting");
  const state = keepLocalState ? existing.state : remote.state;
  const dueAt = remote.source === "gmail" && existing ? existing.dueAt : remote.dueAt;
  const localNote =
    existing && existing.state === "blocked" && state !== "blocked" && remote.source === "jira" ? null : (existing?.localNote ?? null);
  const changed =
    !existing ||
    existing.state !== state ||
    existing.sourceStatus !== remote.sourceStatus ||
    existing.title !== remote.title ||
    (existing.dueAt?.getTime() ?? null) !== (dueAt?.getTime() ?? null);
  return {
    id: remote.id,
    source: remote.source,
    externalId: remote.externalId,
    ref: remote.ref,
    title: remote.title,
    url: remote.url,
    state,
    sourceStatus: remote.sourceStatus,
    dueAt,
    localNote,
    snoozedUntil: existing?.snoozedUntil ?? null,
    sourceUpdatedAt: remote.sourceUpdatedAt,
    meta: remote.meta ? JSON.stringify(remote.meta) : null,
    nudgedOn: existing?.nudgedOn ?? null,
    headsUpOn: existing?.headsUpOn ?? null,
    completedAt: state === "done" ? (existing?.completedAt ?? now) : null,
    // A new task's "last change" is its last activity in the source; later changes use the sync time.
    updatedAt: !existing ? (remote.sourceUpdatedAt ?? now) : changed ? now : existing.updatedAt,
  };
}

export interface SyncReport {
  synced: SourceId[];
  failed: { source: SourceId; message: string }[];
}

/** Pulls open tasks from every enabled source and reconciles the local store. */
export async function syncTasks(ctx: Kairo): Promise<SyncReport> {
  const settings = await getSettings(ctx);
  const now = ctx.now();
  const report: SyncReport = { synced: [], failed: [] };
  for (const connector of ctx.connectors.taskSources()) {
    if (connector.mode === "off" || !(await ctx.connectors.isEnabled(connector.id))) continue;
    let remote: RemoteTask[];
    try {
      remote = await connector.listTasks({ timezone: settings.timezone, displayName: settings.displayName });
      ctx.connectors.setLastError(connector.id, null);
    } catch (err) {
      const message = errorMessage(err);
      ctx.connectors.setLastError(connector.id, message);
      report.failed.push({ source: connector.id, message });
      ctx.log.warn(`Sync from ${connector.name} failed: ${message}`);
      continue;
    }
    const existing = await ctx.prisma.task.findMany({ where: { source: connector.id } });
    const byId = new Map(existing.map((r) => [r.id, r]));
    const seen = new Set<string>();
    for (const r of remote) {
      seen.add(r.id);
      const data = mergeRemote(r, byId.get(r.id), now);
      await ctx.prisma.task.upsert({ where: { id: r.id }, create: data, update: data });
    }
    for (const row of existing) {
      if (seen.has(row.id) || row.state === "done") continue;
      await ctx.prisma.task.update({
        where: { id: row.id },
        data: {
          state: "done",
          completedAt: now,
          updatedAt: now,
          localNote: connector.id === "gmail" ? "Archived in Gmail" : `No longer open in ${connector.name}`,
        },
      });
    }
    report.synced.push(connector.id);
  }
  const iso = now.toISOString();
  await ctx.prisma.meta.upsert({ where: { key: LAST_SYNC_KEY }, create: { key: LAST_SYNC_KEY, value: iso }, update: { value: iso } });
  return report;
}

/** Removes open tasks of a disconnected source. */
export async function removeOpenTasks(ctx: Kairo, source: SourceId) {
  await ctx.prisma.task.deleteMany({ where: { source, state: { not: "done" } } });
}

export async function snoozeTask(ctx: Kairo, id: string, until: Date): Promise<TaskRow | null> {
  const row = await ctx.prisma.task.findUnique({ where: { id } });
  if (!row) return null;
  return ctx.prisma.task.update({ where: { id }, data: { snoozedUntil: until, updatedAt: ctx.now() } });
}
