/**
 * Kairo shared contract.
 * The single source of truth for data shapes exchanged between apps/api and apps/web.
 * Change this file first, then update both apps.
 */
import { z } from "zod";

// ---------- Sources ----------
export const SourceId = z.enum(["jira", "gmail", "google_chat"]);
export type SourceId = z.infer<typeof SourceId>;

export const IntegrationStatus = z.enum(["connected", "not_connected", "error", "mock"]);
export type IntegrationStatus = z.infer<typeof IntegrationStatus>;

export const Integration = z.object({
  id: SourceId,
  name: z.string(), // "Jira", "Gmail", "Google Chat"
  status: IntegrationStatus,
  reads: z.string(), // what Kairo reads, plain words
  writes: z.string(), // what Kairo writes back, plain words
  detail: z.string().nullable(), // e.g. account email, Jira site, or error message
});
export type Integration = z.infer<typeof Integration>;

// ---------- Tasks ----------
export const TaskState = z.enum(["open", "in_progress", "blocked", "waiting", "done"]);
export type TaskState = z.infer<typeof TaskState>;

export const Task = z.object({
  id: z.string(), // Kairo id, e.g. "jira:PAY-318" or "gmail:<threadId>"
  source: SourceId,
  externalId: z.string(), // Jira issue key, Gmail thread id, Chat message name
  ref: z.string(), // short human label: "PAY-318", "From: vendor support"
  title: z.string(),
  url: z.string().nullable(), // deep link to the source
  state: TaskState,
  sourceStatus: z.string().nullable(), // raw status in the source, e.g. "In Review"
  dueAt: z.string().datetime().nullable(), // ISO 8601
  note: z.string().nullable(), // why it is on the list: "No update for 3 days"
  snoozedUntil: z.string().datetime().nullable(),
  updatedAt: z.string().datetime(),
});
export type Task = z.infer<typeof Task>;

export const TaskView = z.enum(["today", "week", "waiting", "done"]);
export type TaskView = z.infer<typeof TaskView>;

export const TaskSummary = z.object({
  dueToday: z.number().int(),
  overdue: z.number().int(),
  fromMessages: z.number().int(), // tasks that came from mail / chat
  syncedThisWeek: z.number().int(), // updates written back this week
});
export type TaskSummary = z.infer<typeof TaskSummary>;

export const TasksResponse = z.object({
  tasks: z.array(Task),
  summary: TaskSummary,
  lastSyncedAt: z.string().datetime().nullable(),
});
export type TasksResponse = z.infer<typeof TasksResponse>;

// ---------- Updates (plain words -> actions) ----------
export const ActionType = z.enum([
  "complete", // mark done in the source
  "set_status", // move to a named status (Jira transition)
  "comment", // add a comment / note
  "set_due_date", // change due date
  "mark_blocked", // flag as blocked, with reason
  "draft_email_reply", // create a Gmail draft reply for the user to approve
  "snooze", // Kairo-only: hide until a time
]);
export type ActionType = z.infer<typeof ActionType>;

/** What the AI (or the rule-based fallback) proposes. */
export const PlannedAction = z.object({
  taskId: z.string(),
  type: ActionType,
  status: z.string().nullable(), // for set_status
  comment: z.string().nullable(), // for comment / mark_blocked
  dueDate: z.string().nullable(), // YYYY-MM-DD for set_due_date
  emailBody: z.string().nullable(), // for draft_email_reply
  snoozeUntil: z.string().nullable(), // ISO for snooze
});
export type PlannedAction = z.infer<typeof PlannedAction>;

export const UpdatePlan = z.object({
  summary: z.string(), // one sentence, shown back to the user
  actions: z.array(PlannedAction),
  unmatched: z.array(z.string()), // parts of the message no task matched
  clarification: z.string().nullable(), // question to ask if the message is ambiguous
});
export type UpdatePlan = z.infer<typeof UpdatePlan>;

export const AppliedAction = PlannedAction.extend({
  id: z.string(),
  source: SourceId.or(z.literal("kairo")),
  taskRef: z.string(),
  result: z.enum(["applied", "failed", "skipped"]),
  message: z.string(), // "AUTH-142 moved to Done"
  undoable: z.boolean(),
});
export type AppliedAction = z.infer<typeof AppliedAction>;

export const UpdateResult = z.object({
  id: z.string(),
  text: z.string(),
  summary: z.string(),
  actions: z.array(AppliedAction),
  unmatched: z.array(z.string()),
  clarification: z.string().nullable(),
  createdAt: z.string().datetime(),
  undoneAt: z.string().datetime().nullable(),
});
export type UpdateResult = z.infer<typeof UpdateResult>;

export const CreateUpdateRequest = z.object({
  text: z.string().min(1).max(4000),
  channel: z.enum(["app", "google_chat"]).default("app"),
});
export type CreateUpdateRequest = z.infer<typeof CreateUpdateRequest>;

// ---------- Activity ----------
export const ActivityEntry = z.object({
  id: z.string(),
  at: z.string().datetime(),
  source: SourceId.or(z.literal("kairo")),
  text: z.string(), // "AUTH-141 moved to Done and comment added"
  updateId: z.string().nullable(),
});
export type ActivityEntry = z.infer<typeof ActivityEntry>;

// ---------- Chat (in-app mirror of the Google Chat DM) ----------
export const ChatMessage = z.object({
  id: z.string(),
  role: z.enum(["kairo", "user"]),
  kind: z.enum(["morning_brief", "nudge", "update_reply", "message"]),
  text: z.string(),
  channel: z.enum(["app", "google_chat"]),
  updateId: z.string().nullable(), // set on Kairo's confirmation of an update
  createdAt: z.string().datetime(),
});
export type ChatMessage = z.infer<typeof ChatMessage>;

export const SendChatRequest = z.object({ text: z.string().min(1).max(4000) });
export type SendChatRequest = z.infer<typeof SendChatRequest>;

// ---------- Settings ----------
export const Settings = z.object({
  displayName: z.string(),
  timezone: z.string(), // IANA, e.g. "Asia/Kolkata"
  reminderChannel: z.enum(["google_chat", "app"]),
  morningBriefTime: z.string().regex(/^\d{2}:\d{2}$/), // "09:00"
  quietHours: z.enum(["after_18_and_weekends", "after_20", "never"]),
  maxRemindersPerDay: z.number().int().min(1).max(10),
  askBeforePostingInSharedSpaces: z.boolean(),
});
export type Settings = z.infer<typeof Settings>;

export const Me = z.object({
  displayName: z.string(),
  email: z.string().nullable(),
  mockMode: z.boolean(), // true when running with fake connectors
  aiMode: z.enum(["claude", "rules"]), // which update parser is active
});
export type Me = z.infer<typeof Me>;

// ---------- Errors ----------
export const ApiError = z.object({
  error: z.object({ code: z.string(), message: z.string() }),
});
export type ApiError = z.infer<typeof ApiError>;

/**
 * REST API (all under /api, JSON):
 *
 * GET    /api/health                      -> { ok: true }
 * GET    /api/me                          -> Me
 * GET    /api/tasks?view=today|week|waiting|done -> TasksResponse
 * POST   /api/tasks/sync                  -> TasksResponse (pulls from all connected sources)
 * POST   /api/tasks/:id/complete          -> UpdateResult (same path as a plain-words update)
 * POST   /api/tasks/:id/snooze  {until}   -> Task
 * POST   /api/updates  CreateUpdateRequest -> UpdateResult
 * GET    /api/updates                     -> UpdateResult[] (newest first, max 50)
 * POST   /api/updates/:id/undo            -> UpdateResult
 * GET    /api/activity                    -> ActivityEntry[] (newest first, max 50)
 * GET    /api/chat/messages               -> ChatMessage[] (oldest first)
 * POST   /api/chat/messages SendChatRequest -> ChatMessage[] (the user's message + Kairo's reply)
 * GET    /api/integrations                -> Integration[]
 * POST   /api/integrations/:id/connect    -> { authUrl: string | null, integration: Integration }
 * POST   /api/integrations/:id/disconnect -> Integration
 * GET    /api/auth/google/callback        -> redirects to the web app /connect
 * GET    /api/settings                    -> Settings
 * PUT    /api/settings  Settings          -> Settings
 * POST   /api/reminders/run {kind: "morning_brief" | "nudge"} -> ChatMessage | null (manual trigger for demos/tests)
 *
 * Errors: non-2xx with ApiError body.
 */
