import type { ActionType, IntegrationStatus, PlannedAction, SourceId, TaskState } from "@kairo/shared";
import type { Task as TaskRow } from "@prisma/client";

/** A task as a connector reports it (before Kairo-local fields are merged in). */
export interface RemoteTask {
  id: string; // "jira:PAY-318"
  source: SourceId;
  externalId: string;
  ref: string;
  title: string;
  url: string | null;
  state: TaskState;
  sourceStatus: string | null;
  dueAt: Date | null;
  sourceUpdatedAt: Date | null;
  meta: Record<string, unknown> | null;
}

/** Local task fields an applied action changes; persisted by the executor and restored on undo. */
export interface TaskPatch {
  state?: TaskState;
  sourceStatus?: string | null;
  dueAt?: Date | null;
  localNote?: string | null;
  snoozedUntil?: Date | null;
  completedAt?: Date | null;
}

export interface ApplyOutcome {
  /** Shown to the user, e.g. "AUTH-142 moved to Done". */
  message: string;
  undoable: boolean;
  /** Remote values before the change (e.g. previous Jira status, Gmail labels). */
  remotePrevious?: unknown;
  /** Ids created by the change (comment id, draft id). */
  undoData?: unknown;
  /** What to change on the stored task. */
  taskPatch: TaskPatch;
}

export interface UndoRequest {
  action: PlannedAction;
  task: TaskRow;
  remotePrevious: unknown;
  undoData: unknown;
}

export interface ConnectorContext {
  timezone: string;
  displayName: string;
}

export type ConnectorMode = "real" | "mock" | "off";

export interface ConnectorStatus {
  status: IntegrationStatus;
  detail: string | null;
}

/** Every source implements this, in a real and a mock flavour. */
export interface Connector {
  readonly id: SourceId;
  readonly name: string;
  readonly mode: ConnectorMode;
  readonly reads: string;
  readonly writes: string;
  status(): Promise<ConnectorStatus>;
  /** Tasks currently open in the source. */
  listTasks(ctx: ConnectorContext): Promise<RemoteTask[]>;
  supports(type: ActionType): boolean;
  apply(action: PlannedAction, task: TaskRow, ctx: ConnectorContext): Promise<ApplyOutcome>;
  undo(req: UndoRequest, ctx: ConnectorContext): Promise<void>;
  /** Starts a connection. Returns an OAuth URL when the user must consent in a browser. */
  connect(): Promise<{ authUrl: string | null }>;
  disconnect(): Promise<void>;
}

/** An incoming message from the user on an external channel (Google Chat DM). */
export interface IncomingChatMessage {
  text: string;
  space: string;
  thread: string | null;
  messageName: string | null;
  senderEmail: string | null;
}

/** Google Chat is a channel, not a task source: it sends reminders and receives replies. */
export interface ChatChannel extends Connector {
  /** True when a DM can be delivered (configured and a DM space is known). */
  canSend(): Promise<boolean>;
  send(text: string, opts?: { thread?: string | null }): Promise<{ name: string | null }>;
  startListening(onMessage: (msg: IncomingChatMessage) => Promise<string | null>): Promise<void>;
  stopListening(): Promise<void>;
}

/** A write recorded by a mock connector (used by tests and the debug endpoint). */
export interface MockWrite {
  at: string;
  source: SourceId;
  op: string;
  target: string;
  payload: unknown;
}

export const INTEGRATION_TEXT: Record<SourceId, { name: string; reads: string; writes: string }> = {
  jira: {
    name: "Jira",
    reads: "Issues assigned to you that are not done",
    writes: "Status changes, comments, due dates and the blocked label",
  },
  gmail: {
    name: "Gmail",
    reads: "Inbox threads from the last 7 days that wait on you, and starred threads",
    writes: "Draft replies for you to send (never sent automatically) and the Kairo/Done label",
  },
  google_chat: {
    name: "Google Chat",
    reads: "Your replies to Kairo in your direct message",
    writes: "Morning briefs, nudges and confirmations in your direct message",
  },
};
