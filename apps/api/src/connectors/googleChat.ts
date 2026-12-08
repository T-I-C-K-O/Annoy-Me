import { existsSync } from "node:fs";
import type { ActionType } from "@kairo/shared";
import { PubSub, type Message, type Subscription } from "@google-cloud/pubsub";
import { google, type chat_v1 } from "googleapis";
import { ConnectorError, errorMessage } from "../lib/errors.js";
import {
  INTEGRATION_TEXT,
  type ApplyOutcome,
  type ChatChannel,
  type ConnectorMode,
  type ConnectorStatus,
  type IncomingChatMessage,
  type MockWrite,
  type RemoteTask,
} from "./types.js";

export const CHAT_SCOPES = ["https://www.googleapis.com/auth/chat.bot"];

/** The slice of the Chat API Kairo uses (app authentication). */
export interface ChatApi {
  findDirectMessage(user: string): Promise<string | null>;
  createMessage(space: string, text: string, thread?: string | null): Promise<{ name: string | null }>;
}

/** Source of incoming Chat events. Real: Pub/Sub pull subscription. */
export interface ChatInbox {
  start(onEvent: (event: unknown) => Promise<void>, onError: (err: Error) => void): Promise<void>;
  stop(): Promise<void>;
}

export class GoogleChatApi implements ChatApi {
  private readonly chat: chat_v1.Chat;

  constructor(serviceAccountFile: string) {
    const auth = new google.auth.GoogleAuth({ keyFile: serviceAccountFile, scopes: CHAT_SCOPES });
    this.chat = google.chat({ version: "v1", auth });
  }

  async findDirectMessage(user: string): Promise<string | null> {
    try {
      const res = await this.chat.spaces.findDirectMessage({ name: user });
      return res.data.name ?? null;
    } catch {
      return null;
    }
  }

  async createMessage(space: string, text: string, thread?: string | null) {
    const res = await this.chat.spaces.messages.create({
      parent: space,
      ...(thread ? { messageReplyOption: "REPLY_MESSAGE_FALLBACK_TO_NEW_THREAD" } : {}),
      requestBody: { text, ...(thread ? { thread: { name: thread } } : {}) },
    });
    return { name: res.data.name ?? null };
  }
}

export class PubSubChatInbox implements ChatInbox {
  private subscription: Subscription | null = null;

  constructor(
    private readonly opts: { projectId: string | null; keyFilename: string; subscription: string },
  ) {}

  async start(onEvent: (event: unknown) => Promise<void>, onError: (err: Error) => void) {
    const pubsub = new PubSub({ projectId: this.opts.projectId ?? undefined, keyFilename: this.opts.keyFilename });
    const sub = pubsub.subscription(this.opts.subscription);
    sub.on("message", (message: Message) => {
      let event: unknown;
      try {
        event = JSON.parse(message.data.toString("utf8"));
      } catch {
        message.ack();
        return;
      }
      onEvent(event)
        .catch((err) => onError(err instanceof Error ? err : new Error(String(err))))
        .finally(() => message.ack());
    });
    sub.on("error", (err: Error) => onError(err));
    this.subscription = sub;
  }

  async stop() {
    if (this.subscription) {
      this.subscription.removeAllListeners();
      await this.subscription.close();
      this.subscription = null;
    }
  }
}

interface ChatEventShape {
  type?: string;
  message?: ChatEventMessage;
  space?: { name?: string };
  user?: { email?: string; type?: string };
  chat?: {
    user?: { email?: string; type?: string };
    messagePayload?: { message?: ChatEventMessage; space?: { name?: string } };
    addedToSpacePayload?: { space?: { name?: string } };
  };
}
interface ChatEventMessage {
  name?: string;
  text?: string;
  argumentText?: string;
  thread?: { name?: string };
  sender?: { email?: string; type?: string };
  space?: { name?: string };
}

/** Normalises a Chat event (classic Chat app or Workspace add-on shape) delivered via Pub/Sub. */
export function parseChatEvent(raw: unknown):
  | { kind: "message"; message: IncomingChatMessage }
  | { kind: "added"; space: string }
  | { kind: "ignored" } {
  const e = (raw ?? {}) as ChatEventShape;
  const addOnMsg = e.chat?.messagePayload?.message;
  const addedSpace = e.chat?.addedToSpacePayload?.space?.name ?? (e.type === "ADDED_TO_SPACE" ? e.space?.name : undefined);
  if (addedSpace) return { kind: "added", space: addedSpace };
  const msg = e.type === "MESSAGE" ? e.message : addOnMsg;
  if (!msg) return { kind: "ignored" };
  const sender = msg.sender ?? e.user ?? e.chat?.user;
  if (sender?.type === "BOT") return { kind: "ignored" };
  const space = msg.space?.name ?? e.space?.name ?? e.chat?.messagePayload?.space?.name;
  const text = (msg.argumentText ?? msg.text ?? "").trim();
  if (!space || !text) return { kind: "ignored" };
  return {
    kind: "message",
    message: {
      text,
      space,
      thread: msg.thread?.name ?? null,
      messageName: msg.name ?? null,
      senderEmail: sender?.email ?? null,
    },
  };
}

export interface SpaceStore {
  get(): Promise<string | null>;
  set(space: string): Promise<void>;
}

/**
 * Google Chat: posts DMs as the Kairo Chat app (service account, scope chat.bot) and pulls the
 * user's replies from Pub/Sub. Not a task source in phase 1.
 */
export class GoogleChatConnector implements ChatChannel {
  readonly id = "google_chat" as const;
  readonly name = INTEGRATION_TEXT.google_chat.name;
  readonly reads = INTEGRATION_TEXT.google_chat.reads;
  readonly writes = INTEGRATION_TEXT.google_chat.writes;
  private listening = false;
  private lastError: string | null = null;
  private handler: ((msg: IncomingChatMessage) => Promise<string | null>) | null = null;

  constructor(
    private readonly api: ChatApi | null,
    private readonly inbox: ChatInbox | null,
    readonly mode: ConnectorMode,
    private readonly opts: {
      configuredSpace: string | null;
      user: string | null;
      spaceStore: SpaceStore;
      serviceAccountFile: string | null;
      now: () => Date;
      log: (msg: string) => void;
    },
  ) {}

  private async space(): Promise<string | null> {
    if (this.mode === "mock") return "spaces/MOCK-DM";
    if (this.opts.configuredSpace) return this.opts.configuredSpace;
    const stored = await this.opts.spaceStore.get();
    if (stored) return stored;
    if (this.api && this.opts.user) {
      const found = await this.api.findDirectMessage(this.opts.user);
      if (found) {
        await this.opts.spaceStore.set(found);
        return found;
      }
    }
    return null;
  }

  async status(): Promise<ConnectorStatus> {
    if (this.mode === "off" || !this.api) {
      return {
        status: "not_connected",
        detail: "Reminders go to the in-app chat. Add GOOGLE_CHAT_SERVICE_ACCOUNT_FILE (see docs/SETUP.md) to use Google Chat.",
      };
    }
    if (this.mode === "mock") return { status: "mock", detail: "Mock direct message" };
    if (this.opts.serviceAccountFile && !existsSync(this.opts.serviceAccountFile)) {
      return { status: "error", detail: `Service account file not found: ${this.opts.serviceAccountFile}` };
    }
    if (this.lastError) return { status: "error", detail: this.lastError };
    const space = await this.space();
    if (!space) {
      return {
        status: "error",
        detail: "Open Google Chat and send the Kairo app a message once so Kairo learns your DM space.",
      };
    }
    return { status: "connected", detail: `DM ${space}${this.listening ? ", listening for replies" : ""}` };
  }

  async listTasks(): Promise<RemoteTask[]> {
    return [];
  }

  supports(_type: ActionType): boolean {
    return false;
  }

  async apply(): Promise<ApplyOutcome> {
    throw new ConnectorError("google_chat", "Google Chat is not a task source in phase 1");
  }

  async undo(): Promise<void> {}

  async connect() {
    if (this.mode === "real" && this.handler && !this.listening) await this.startListening(this.handler);
    return { authUrl: null };
  }

  async disconnect() {
    await this.stopListening();
  }

  async canSend(): Promise<boolean> {
    if (this.mode === "off" || !this.api) return false;
    return (await this.space()) !== null;
  }

  async send(text: string, opts?: { thread?: string | null }) {
    if (!this.api) throw new ConnectorError("google_chat", "Google Chat is not configured");
    const space = await this.space();
    if (!space) throw new ConnectorError("google_chat", "No Google Chat DM space known yet");
    try {
      const res = await this.api.createMessage(space, text, opts?.thread ?? null);
      this.lastError = null;
      return res;
    } catch (err) {
      this.lastError = errorMessage(err);
      throw new ConnectorError("google_chat", `Could not post to Google Chat: ${errorMessage(err)}`);
    }
  }

  /** Handles one raw Chat event (from Pub/Sub, or from tests / the mock debug route). */
  async handleEvent(raw: unknown): Promise<string | null> {
    const parsed = parseChatEvent(raw);
    if (parsed.kind === "added") {
      await this.opts.spaceStore.set(parsed.space);
      this.opts.log(`Google Chat: Kairo added to ${parsed.space}`);
      return null;
    }
    if (parsed.kind !== "message" || !this.handler) return null;
    if (this.mode === "real" && !this.opts.configuredSpace) await this.opts.spaceStore.set(parsed.message.space);
    const reply = await this.handler(parsed.message);
    if (reply) await this.send(reply, { thread: parsed.message.thread });
    return reply;
  }

  async startListening(onMessage: (msg: IncomingChatMessage) => Promise<string | null>) {
    this.handler = onMessage;
    if (this.mode !== "real" || !this.inbox || this.listening) return;
    try {
      await this.inbox.start(
        (event) => this.handleEvent(event).then(() => undefined),
        (err) => {
          this.lastError = `Pub/Sub: ${err.message}`;
          this.opts.log(`Google Chat Pub/Sub error: ${err.message}`);
        },
      );
      this.listening = true;
    } catch (err) {
      this.lastError = `Pub/Sub: ${errorMessage(err)}`;
    }
  }

  async stopListening() {
    if (this.inbox && this.listening) await this.inbox.stop();
    this.listening = false;
  }
}

/** In-memory Chat API for mock mode: records every post. */
export class MockChatApi implements ChatApi {
  readonly writes: MockWrite[] = [];
  private n = 1;
  constructor(private readonly now: () => Date) {}

  async findDirectMessage() {
    return "spaces/MOCK-DM";
  }

  async createMessage(space: string, text: string, thread?: string | null) {
    const name = `${space}/messages/mock-${this.n++}`;
    this.writes.push({ at: this.now().toISOString(), source: "google_chat", op: "message.create", target: space, payload: { name, text, thread: thread ?? null } });
    return { name };
  }
}
