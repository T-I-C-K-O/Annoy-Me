/**
 * The one typed API client for the web app.
 * Every response is parsed with the shared zod schemas from @kairo/shared.
 */
import { z } from "zod";
import {
  ActivityEntry,
  ApiError,
  ChatMessage,
  Integration,
  Me,
  Settings,
  Task,
  TasksResponse,
  UpdateResult,
  type CreateUpdateRequest,
  type SourceId,
  type TaskView,
} from "@kairo/shared";

export const API_BASE = "/api";

const UNREACHABLE = "I can't reach the Kairo server. Check that the API is running on port 4000.";

/** Thrown for network failures, non-2xx responses and responses that do not match the contract. */
export class ApiRequestError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status: number, code: string) {
    super(message);
    this.name = "ApiRequestError";
    this.status = status;
    this.code = code;
  }
}

/**
 * Response of POST /api/integrations/:id/connect.
 * Composed from shared schemas; the contract documents this shape but does not export a schema for it.
 */
export const ConnectIntegrationResponse = z.object({
  authUrl: z.string().nullable(),
  integration: Integration,
});
export type ConnectIntegrationResponse = z.infer<typeof ConnectIntegrationResponse>;

export type ReminderKind = "morning_brief" | "nudge";

interface RequestOptions {
  method?: "GET" | "POST" | "PUT" | "DELETE";
  body?: unknown;
}

async function request<T>(schema: z.ZodType<T>, path: string, options: RequestOptions = {}): Promise<T> {
  const { method = "GET", body } = options;
  const headers: Record<string, string> = { accept: "application/json" };
  if (body !== undefined) headers["content-type"] = "application/json";

  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiRequestError(UNREACHABLE, 0, "network_error");
  }

  const raw = await res.text();
  let data: unknown = null;
  if (raw) {
    try {
      data = JSON.parse(raw);
    } catch {
      data = undefined;
    }
  }

  if (!res.ok) {
    const err = ApiError.safeParse(data);
    if (err.success) throw new ApiRequestError(err.data.error.message, res.status, err.data.error.code);
    // The Vite dev proxy answers an empty 5xx when the API is not running.
    if (res.status >= 500 && !raw) throw new ApiRequestError(UNREACHABLE, res.status, "network_error");
    throw new ApiRequestError(`The server answered with an error (${res.status}).`, res.status, "http_error");
  }

  const parsed = schema.safeParse(data);
  if (!parsed.success) {
    if (import.meta.env.DEV) console.error(`Response from ${method} ${path} did not match the contract`, parsed.error);
    throw new ApiRequestError(
      `The server sent a response I don't understand (${method} ${path}).`,
      res.status,
      "invalid_response",
    );
  }
  return parsed.data;
}

const id = (value: string) => encodeURIComponent(value);

export const api = {
  getMe: () => request(Me, "/me"),

  getTasks: (view: TaskView) => request(TasksResponse, `/tasks?view=${view}`),
  syncTasks: () => request(TasksResponse, "/tasks/sync", { method: "POST" }),
  completeTask: (taskId: string) => request(UpdateResult, `/tasks/${id(taskId)}/complete`, { method: "POST" }),
  snoozeTask: (taskId: string, until: string) =>
    request(Task, `/tasks/${id(taskId)}/snooze`, { method: "POST", body: { until } }),

  createUpdate: (body: CreateUpdateRequest) => request(UpdateResult, "/updates", { method: "POST", body }),
  listUpdates: () => request(z.array(UpdateResult), "/updates"),
  undoUpdate: (updateId: string) => request(UpdateResult, `/updates/${id(updateId)}/undo`, { method: "POST" }),

  getActivity: () => request(z.array(ActivityEntry), "/activity"),

  getChatMessages: () => request(z.array(ChatMessage), "/chat/messages"),
  sendChatMessage: (text: string) =>
    request(z.array(ChatMessage), "/chat/messages", { method: "POST", body: { text } }),

  getIntegrations: () => request(z.array(Integration), "/integrations"),
  connectIntegration: (source: SourceId) =>
    request(ConnectIntegrationResponse, `/integrations/${source}/connect`, { method: "POST" }),
  disconnectIntegration: (source: SourceId) =>
    request(Integration, `/integrations/${source}/disconnect`, { method: "POST" }),

  getSettings: () => request(Settings, "/settings"),
  saveSettings: (settings: Settings) => request(Settings, "/settings", { method: "PUT", body: settings }),

  runReminder: (kind: ReminderKind) =>
    request(ChatMessage.nullable(), "/reminders/run", { method: "POST", body: { kind } }),
};

export type Api = typeof api;

export function errorMessage(err: unknown): string {
  if (err instanceof ApiRequestError) return err.message;
  if (err instanceof Error) return err.message;
  return "Something went wrong.";
}
