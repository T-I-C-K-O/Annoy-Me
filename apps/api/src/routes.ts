import { randomUUID } from "node:crypto";
import {
  ActivityEntry,
  ChatMessage,
  CreateUpdateRequest,
  Integration,
  Me,
  SendChatRequest,
  Settings,
  SourceId,
  Task,
  TasksResponse,
  TaskView,
  UpdateResult,
} from "@kairo/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Kairo } from "./context.js";
import { conflict, errorMessage, notFound } from "./lib/errors.js";
import { output, parseInput } from "./lib/http.js";
import { formatYmdShort, hhmmInTz, ymdInTz } from "./lib/time.js";
import { handleUserMessage } from "./services/chat.js";
import { executePlan, getUpdate, listUpdates, runUpdate, undoUpdate } from "./services/executor.js";
import { focusTaskIds, listMessages } from "./services/messages.js";
import { runReminder } from "./services/reminders.js";
import { getSettings, updateSettings } from "./services/settings.js";
import { getTasksResponse, removeOpenTasks, snoozeTask, syncTasks, toApiTask } from "./services/tasks.js";

// Request shapes that the contract documents in its route list but does not export as schemas.
// Proposed for packages/shared: SnoozeRequest, RunReminderRequest, ConnectResponse.
const SnoozeRequest = z.object({ until: z.iso.datetime({ offset: true }) });
const RunReminderRequest = z.object({
  kind: z.enum(["morning_brief", "nudge"]),
  /** Optional, not in the contract: apply quiet hours / max-per-day like the scheduler does. */
  respectRules: z.boolean().optional(),
});
const ConnectResponse = z.object({ authUrl: z.string().nullable(), integration: Integration });
const Health = z.object({ ok: z.literal(true) });
const ViewQuery = z.object({ view: TaskView.default("today") });
const IdParams = z.object({ id: z.string().min(1) });
const SourceParams = z.object({ id: SourceId });
const CallbackQuery = z.object({ code: z.string().optional(), state: z.string().optional(), error: z.string().optional() });

export function registerRoutes(app: FastifyInstance, ctx: Kairo) {
  app.get("/api/health", async () => output(Health, { ok: true }));

  app.get("/api/me", async () => {
    const settings = await getSettings(ctx);
    const email =
      (await ctx.connectors.oauth?.storedEmail()) ?? ctx.config.jira?.email ?? (ctx.config.mock ? "you@example.com" : null);
    return output(Me, {
      displayName: settings.displayName,
      email,
      mockMode: ctx.config.mock,
      aiMode: ctx.parser.mode,
    });
  });

  // ---------- Tasks ----------
  app.get("/api/tasks", async (req) => {
    const { view } = parseInput(ViewQuery, req.query, "query");
    return output(TasksResponse, await getTasksResponse(ctx, view));
  });

  app.post("/api/tasks/sync", async (req) => {
    const { view } = parseInput(ViewQuery, req.query, "query");
    await syncTasks(ctx);
    return output(TasksResponse, await getTasksResponse(ctx, view));
  });

  app.post("/api/tasks/:id/complete", async (req) => {
    const { id } = parseInput(IdParams, req.params, "path");
    const task = await ctx.prisma.task.findUnique({ where: { id } });
    if (!task) throw notFound(`Task ${id} not found`);
    if (task.state === "done") throw conflict(`${task.ref} is already done.`, "already_done");
    const result = await executePlan(ctx, `Mark ${task.ref} done`, "app", {
      summary: `Marked ${task.ref} done.`,
      actions: [
        { taskId: id, type: "complete", status: null, comment: null, dueDate: null, emailBody: null, snoozeUntil: null },
      ],
      unmatched: [],
      clarification: null,
    });
    return output(UpdateResult, result);
  });

  app.post("/api/tasks/:id/snooze", async (req) => {
    const { id } = parseInput(IdParams, req.params, "path");
    const { until } = parseInput(SnoozeRequest, req.body);
    const untilDate = new Date(until);
    const row = await snoozeTask(ctx, id, untilDate);
    if (!row) throw notFound(`Task ${id} not found`);
    const settings = await getSettings(ctx);
    const tz = settings.timezone;
    const sameDay = ymdInTz(untilDate, tz) === ymdInTz(ctx.now(), tz);
    await ctx.prisma.activity.create({
      data: {
        id: randomUUID(),
        at: ctx.now(),
        source: "kairo",
        text: `${row.ref} snoozed until ${sameDay ? "" : `${formatYmdShort(ymdInTz(untilDate, tz))} `}${hhmmInTz(untilDate, tz)}`,
        updateId: null,
      },
    });
    return output(Task, toApiTask(row, ctx.now(), tz));
  });

  // ---------- Updates ----------
  app.post("/api/updates", async (req) => {
    const body = parseInput(CreateUpdateRequest, req.body);
    const { result } = await runUpdate(ctx, body.text, body.channel, { focusTaskIds: await focusTaskIds(ctx) });
    return output(UpdateResult, result);
  });

  app.get("/api/updates", async () => output(z.array(UpdateResult), await listUpdates(ctx)));

  app.get("/api/updates/:id", async (req) => {
    const { id } = parseInput(IdParams, req.params, "path");
    return output(UpdateResult, await getUpdate(ctx, id));
  });

  app.post("/api/updates/:id/undo", async (req) => {
    const { id } = parseInput(IdParams, req.params, "path");
    return output(UpdateResult, await undoUpdate(ctx, id));
  });

  // ---------- Activity ----------
  app.get("/api/activity", async () => {
    const rows = await ctx.prisma.activity.findMany({ orderBy: { at: "desc" }, take: 50 });
    return output(
      z.array(ActivityEntry),
      rows.map((r) => ({ id: r.id, at: r.at.toISOString(), source: r.source, text: r.text, updateId: r.updateId })),
    );
  });

  // ---------- Chat ----------
  app.get("/api/chat/messages", async () => output(z.array(ChatMessage), await listMessages(ctx)));

  app.post("/api/chat/messages", async (req) => {
    const { text } = parseInput(SendChatRequest, req.body);
    return output(z.array(ChatMessage), await handleUserMessage(ctx, text, "app"));
  });

  // ---------- Integrations ----------
  app.get("/api/integrations", async () => output(z.array(Integration), await ctx.connectors.integrations()));

  app.post("/api/integrations/:id/connect", async (req) => {
    const { id } = parseInput(SourceParams, req.params, "path");
    await ctx.connectors.setEnabled(id, true);
    ctx.connectors.setLastError(id, null);
    const { authUrl } = await ctx.connectors.get(id).connect();
    if (!authUrl && id !== "google_chat") {
      const report = await syncTasks(ctx);
      const failure = report.failed.find((f) => f.source === id);
      if (failure) ctx.log.warn(`Connect ${id}: ${failure.message}`);
    }
    return output(ConnectResponse, { authUrl, integration: await ctx.connectors.integration(id) });
  });

  app.post("/api/integrations/:id/disconnect", async (req) => {
    const { id } = parseInput(SourceParams, req.params, "path");
    await ctx.connectors.get(id).disconnect();
    await ctx.connectors.setEnabled(id, false);
    await removeOpenTasks(ctx, id);
    return output(Integration, await ctx.connectors.integration(id));
  });

  app.get("/api/auth/google/callback", async (req, reply) => {
    const q = parseInput(CallbackQuery, req.query, "query");
    // encodeURIComponent (spaces as %20) so both URLSearchParams and decodeURIComponent read it back.
    const back = (params: Record<string, string>) =>
      reply.redirect(
        `${ctx.config.webUrl}/connect?${Object.entries(params)
          .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
          .join("&")}`,
      );
    if (q.error) return back({ error: `Google sign-in was cancelled or failed: ${q.error}` });
    if (!ctx.connectors.oauth) return back({ error: "Gmail is not configured on the server (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET)." });
    if (!q.code) return back({ error: "Google did not return an authorization code." });
    try {
      await ctx.connectors.oauth.handleCallback(q.code, q.state);
      await ctx.connectors.setEnabled("gmail", true);
      ctx.connectors.setLastError("gmail", null);
      await syncTasks(ctx);
      return back({ connected: "gmail" });
    } catch (err) {
      ctx.log.warn(`Google OAuth callback failed: ${errorMessage(err)}`);
      return back({ error: errorMessage(err) });
    }
  });

  // ---------- Settings ----------
  app.get("/api/settings", async () => output(Settings, await getSettings(ctx)));

  app.put("/api/settings", async (req) => {
    const body = parseInput(Settings, req.body);
    return output(Settings, await updateSettings(ctx, body));
  });

  // ---------- Reminders ----------
  app.post("/api/reminders/run", async (req, reply) => {
    const { kind, respectRules } = parseInput(RunReminderRequest, req.body);
    const msg = await runReminder(ctx, kind, { respectRules: respectRules ?? false });
    if (!msg) return reply.type("application/json").send("null");
    return output(ChatMessage, msg);
  });

  // ---------- Mock-mode helpers (not part of the contract; only registered with fake connectors) ----------
  if (ctx.config.mock) {
    app.get("/api/debug/mock-writes", async () => ctx.connectors.mockWrites());

    /** Simulates the user replying in the Google Chat DM (same path as a Pub/Sub event). */
    app.post("/api/debug/google-chat/incoming", async (req) => {
      const { text } = parseInput(SendChatRequest, req.body);
      const reply = await ctx.connectors.chat.handleEvent({
        type: "MESSAGE",
        message: {
          name: `spaces/MOCK-DM/messages/user-${Date.now()}`,
          text,
          sender: { type: "HUMAN", email: "you@example.com" },
          space: { name: "spaces/MOCK-DM" },
        },
      });
      return { reply };
    });
  }
}
