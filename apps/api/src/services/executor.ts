import { randomUUID } from "node:crypto";
import {
  AppliedAction,
  UpdateResult,
  type ActionType,
  type PlannedAction,
  type Settings,
  type SourceId,
  type UpdatePlan,
} from "@kairo/shared";
import type { AppliedAction as AppliedRow, Task as TaskRow, Update as UpdateRow } from "@prisma/client";
import type { ApplyOutcome, TaskPatch } from "../connectors/types.js";
import type { Kairo } from "../context.js";
import { conflict, errorMessage, notFound } from "../lib/errors.js";
import { dueAtFromYmd, formatYmdShort, hhmmInTz, ymdInTz } from "../lib/time.js";
import type { ParseOutcome } from "../parser/index.js";
import { getSettings } from "./settings.js";
import { parserTasks } from "./tasks.js";

type Channel = "app" | "google_chat";
type ActionSource = SourceId | "kairo";

interface Previous {
  task: Record<string, string | null>;
  remote: unknown;
}

const PATCH_KEYS = ["state", "sourceStatus", "dueAt", "localNote", "snoozedUntil", "completedAt"] as const;

function serializePatchValue(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v.toISOString();
  return String(v);
}

/** Snapshot of the fields a patch will touch, so undo restores exactly those. */
function snapshot(task: TaskRow, patch: TaskPatch): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const key of PATCH_KEYS) if (key in patch) out[key] = serializePatchValue(task[key]);
  return out;
}

function restoreData(snap: Record<string, string | null>) {
  const data: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(snap)) {
    if (key === "dueAt" || key === "snoozedUntil" || key === "completedAt") data[key] = value ? new Date(value) : null;
    else data[key] = value;
  }
  return data;
}

const LOCAL_FALLBACK: ActionType[] = ["set_due_date", "mark_blocked", "comment"];

function skippedMessage(type: ActionType, task: TaskRow, sourceName: string): string {
  switch (type) {
    case "draft_email_reply":
      return `${task.ref} is not an email thread, so no reply was drafted`;
    case "set_status":
      return `${sourceName} has no statuses to move ${task.ref} to; say "done" to finish it`;
    default:
      return `${sourceName} cannot ${type.replace(/_/g, " ")} on ${task.ref}`;
  }
}

/** Applies a Kairo-only change (snooze, or a field the source cannot store). */
function localOutcome(action: PlannedAction, task: TaskRow, settings: Settings, sourceName: string, now: Date): ApplyOutcome {
  const tz = settings.timezone;
  switch (action.type) {
    case "snooze": {
      const until = new Date(action.snoozeUntil!);
      const day = ymdInTz(until, tz);
      const today = ymdInTz(now, tz);
      return {
        message: `${task.ref} snoozed until ${day === today ? "" : `${formatYmdShort(day)} `}${hhmmInTz(until, tz)}`,
        undoable: true,
        taskPatch: { snoozedUntil: until },
      };
    }
    case "set_due_date":
      return {
        message: `${task.ref} due date set to ${formatYmdShort(action.dueDate!)} in Kairo (${sourceName} has no due dates)`,
        undoable: true,
        taskPatch: { dueAt: dueAtFromYmd(action.dueDate!, tz) },
      };
    case "mark_blocked": {
      const note = action.comment?.trim() || "Blocked.";
      return { message: `${task.ref} marked blocked in Kairo`, undoable: true, taskPatch: { state: "blocked", localNote: note } };
    }
    case "comment":
      return {
        message: `Note saved on ${task.ref} in Kairo`,
        undoable: true,
        taskPatch: { localNote: action.comment?.trim() || null },
      };
    default:
      throw new Error(`No local handling for ${action.type}`);
  }
}

interface ActionRecord {
  planned: PlannedAction;
  source: ActionSource;
  taskRef: string;
  result: "applied" | "failed" | "skipped";
  message: string;
  undoable: boolean;
  previous: Previous | null;
  undoData: unknown;
}

async function applyOne(ctx: Kairo, action: PlannedAction, settings: Settings): Promise<ActionRecord> {
  const task = await ctx.prisma.task.findUnique({ where: { id: action.taskId } });
  const base = { planned: action, previous: null, undoData: null, undoable: false };
  if (!task) {
    return { ...base, source: "kairo", taskRef: action.taskId, result: "failed", message: `Task ${action.taskId} not found` };
  }
  const connector = ctx.connectors.get(task.source as SourceId);
  const connCtx = { timezone: settings.timezone, displayName: settings.displayName };

  let outcome: ApplyOutcome;
  let source: ActionSource;
  try {
    if (action.type === "snooze") {
      if (!action.snoozeUntil || Number.isNaN(Date.parse(action.snoozeUntil))) throw new Error("No valid snooze time");
      outcome = localOutcome(action, task, settings, connector.name, ctx.now());
      source = "kairo";
    } else if (connector.supports(action.type)) {
      if (connector.mode === "off" || !(await ctx.connectors.isEnabled(connector.id))) {
        return { ...base, source: task.source as SourceId, taskRef: task.ref, result: "failed", message: `${connector.name} is not connected, so ${task.ref} was not updated` };
      }
      outcome = await connector.apply(action, task, connCtx);
      source = task.source as SourceId;
    } else if (LOCAL_FALLBACK.includes(action.type)) {
      if (action.type === "set_due_date" && !action.dueDate) throw new Error("No due date given");
      outcome = localOutcome(action, task, settings, connector.name, ctx.now());
      source = "kairo";
    } else {
      return { ...base, source: task.source as SourceId, taskRef: task.ref, result: "skipped", message: skippedMessage(action.type, task, connector.name) };
    }
  } catch (err) {
    return {
      ...base,
      source: task.source as SourceId,
      taskRef: task.ref,
      result: "failed",
      message: `Could not update ${task.ref}: ${errorMessage(err)}`,
    };
  }

  const previous: Previous = { task: snapshot(task, outcome.taskPatch), remote: outcome.remotePrevious ?? null };
  await ctx.prisma.task.update({ where: { id: task.id }, data: { ...outcome.taskPatch, updatedAt: ctx.now() } });
  return {
    planned: action,
    source,
    taskRef: task.ref,
    result: "applied",
    message: outcome.message,
    undoable: outcome.undoable,
    previous,
    undoData: outcome.undoData ?? null,
  };
}

export function toAppliedAction(row: AppliedRow): AppliedAction {
  return AppliedAction.parse({
    id: row.id,
    taskId: row.taskId,
    type: row.type,
    status: row.status,
    comment: row.comment,
    dueDate: row.dueDate,
    emailBody: row.emailBody,
    snoozeUntil: row.snoozeUntil,
    source: row.source,
    taskRef: row.taskRef,
    result: row.result,
    message: row.message,
    undoable: row.undoable && row.result === "applied" && !row.undoneAt,
  });
}

export function toUpdateResult(row: UpdateRow & { actions: AppliedRow[] }): UpdateResult {
  return UpdateResult.parse({
    id: row.id,
    text: row.text,
    summary: row.summary,
    actions: [...row.actions].sort((a, b) => a.position - b.position).map(toAppliedAction),
    unmatched: JSON.parse(row.unmatched) as string[],
    clarification: row.clarification,
    createdAt: row.createdAt.toISOString(),
    undoneAt: row.undoneAt ? row.undoneAt.toISOString() : null,
  });
}

/** Applies a plan through the connectors and records the update, applied actions and activity. */
export async function executePlan(ctx: Kairo, text: string, channel: Channel, plan: UpdatePlan): Promise<UpdateResult> {
  const settings = await getSettings(ctx);
  const records: ActionRecord[] = [];
  for (const action of plan.actions) records.push(await applyOne(ctx, action, settings));

  const updateId = randomUUID();
  const now = ctx.now();
  const summary =
    records.length > 0 && records.every((r) => r.result !== "applied")
      ? `Nothing was changed. ${records.map((r) => r.message).join(". ")}.`
      : plan.summary;

  await ctx.prisma.update.create({
    data: {
      id: updateId,
      text,
      channel,
      summary,
      unmatched: JSON.stringify(plan.unmatched),
      clarification: plan.clarification,
      createdAt: now,
      actions: {
        create: records.map((r, i) => ({
          id: randomUUID(),
          position: i,
          taskId: r.planned.taskId,
          type: r.planned.type,
          status: r.planned.status,
          comment: r.planned.comment,
          dueDate: r.planned.dueDate,
          emailBody: r.planned.emailBody,
          snoozeUntil: r.planned.snoozeUntil,
          source: r.source,
          taskRef: r.taskRef,
          result: r.result,
          message: r.message,
          undoable: r.undoable,
          previous: r.previous ? JSON.stringify(r.previous) : null,
          undoData: r.undoData != null ? JSON.stringify(r.undoData) : null,
          createdAt: now,
        })),
      },
    },
  });
  const applied = records.filter((r) => r.result === "applied");
  for (const r of applied) {
    await ctx.prisma.activity.create({ data: { id: randomUUID(), at: now, source: r.source, text: r.message, updateId } });
  }
  return getUpdate(ctx, updateId);
}

/** Text -> parser -> executor. */
export async function runUpdate(
  ctx: Kairo,
  text: string,
  channel: Channel,
  opts: { focusTaskIds?: string[]; parsed?: ParseOutcome } = {},
): Promise<{ result: UpdateResult; parsed: ParseOutcome }> {
  const parsed = opts.parsed ?? (await parseText(ctx, text, opts.focusTaskIds ?? []));
  const result = await executePlan(ctx, text, channel, parsed.plan);
  return { result, parsed };
}

export async function parseText(ctx: Kairo, text: string, focusTaskIds: string[]): Promise<ParseOutcome> {
  const settings = await getSettings(ctx);
  const now = ctx.now();
  return ctx.parser.parse({
    text,
    today: ymdInTz(now, settings.timezone),
    timezone: settings.timezone,
    now,
    displayName: settings.displayName,
    tasks: await parserTasks(ctx, settings.timezone),
    focusTaskIds,
  });
}

export async function getUpdate(ctx: Kairo, id: string): Promise<UpdateResult> {
  const row = await ctx.prisma.update.findUnique({ where: { id }, include: { actions: true } });
  if (!row) throw notFound(`Update ${id} not found`);
  return toUpdateResult(row);
}

export async function listUpdates(ctx: Kairo): Promise<UpdateResult[]> {
  const rows = await ctx.prisma.update.findMany({ orderBy: { createdAt: "desc" }, take: 50, include: { actions: true } });
  return rows.map(toUpdateResult);
}

/** Reverses applied, undoable actions in reverse order. */
export async function undoUpdate(ctx: Kairo, id: string): Promise<UpdateResult> {
  const row = await ctx.prisma.update.findUnique({ where: { id }, include: { actions: true } });
  if (!row) throw notFound(`Update ${id} not found`);
  if (row.undoneAt) throw conflict("This update was already undone.", "already_undone");
  const settings = await getSettings(ctx);
  const now = ctx.now();
  const todo = row.actions
    .filter((a) => a.result === "applied" && a.undoable && !a.undoneAt)
    .sort((a, b) => b.position - a.position);
  const undone: string[] = [];
  const failures: string[] = [];
  for (const a of todo) {
    const task = await ctx.prisma.task.findUnique({ where: { id: a.taskId } });
    if (!task) {
      failures.push(`${a.taskRef}: task no longer exists`);
      continue;
    }
    const previous = (a.previous ? JSON.parse(a.previous) : { task: {}, remote: null }) as Previous;
    const planned: PlannedAction = {
      taskId: a.taskId,
      type: a.type as ActionType,
      status: a.status,
      comment: a.comment,
      dueDate: a.dueDate,
      emailBody: a.emailBody,
      snoozeUntil: a.snoozeUntil,
    };
    try {
      if (a.source !== "kairo") {
        const connector = ctx.connectors.get(a.source as SourceId);
        await connector.undo(
          { action: planned, task, remotePrevious: previous.remote, undoData: a.undoData ? JSON.parse(a.undoData) : null },
          { timezone: settings.timezone, displayName: settings.displayName },
        );
      }
      await ctx.prisma.task.update({ where: { id: task.id }, data: { ...restoreData(previous.task), updatedAt: now } });
      await ctx.prisma.appliedAction.update({ where: { id: a.id }, data: { undoneAt: now } });
      undone.push(a.taskRef);
    } catch (err) {
      failures.push(`${a.taskRef}: ${errorMessage(err)}`);
    }
  }
  await ctx.prisma.update.update({ where: { id }, data: { undoneAt: now } });
  const refs = [...new Set(undone)];
  const text =
    failures.length === 0
      ? `Undid "${row.summary.replace(/\.$/, "")}"${refs.length ? ` (${refs.join(", ")})` : ""}`
      : `Undo partly failed: ${failures.join("; ")}`;
  await ctx.prisma.activity.create({ data: { id: randomUUID(), at: now, source: "kairo", text, updateId: id } });
  if (failures.length > 0) ctx.log.warn(text);
  return getUpdate(ctx, id);
}
