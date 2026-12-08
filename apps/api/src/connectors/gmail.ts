import type { ActionType, PlannedAction } from "@kairo/shared";
import type { Task as TaskRow } from "@prisma/client";
import { google, type gmail_v1 } from "googleapis";
import type { GoogleOAuth } from "../google/oauth.js";
import { ConnectorError, errorMessage } from "../lib/errors.js";
import { gmailThreadUrl } from "./mockData.js";
import {
  INTEGRATION_TEXT,
  type ApplyOutcome,
  type Connector,
  type ConnectorContext,
  type ConnectorMode,
  type ConnectorStatus,
  type RemoteTask,
  type UndoRequest,
} from "./types.js";

export interface GmailThreadSummary {
  id: string;
  subject: string;
  fromName: string;
  fromEmail: string;
  /** Recipients (To + Cc) of the last message, lower-cased addresses. */
  recipients: string[];
  lastFromMe: boolean;
  starred: boolean;
  inInbox: boolean;
  receivedAt: Date;
  messageId: string | null;
  references: string | null;
  snippet: string;
}

export interface DraftInput {
  threadId: string;
  to: string;
  subject: string;
  inReplyTo: string | null;
  references: string | null;
  body: string;
}

/** The slice of the Gmail API Kairo uses. There is deliberately no "send". */
export interface GmailApi {
  profileEmail(): Promise<string>;
  /** Inbox threads from the last 7 days plus starred threads, minus the done label. */
  listCandidateThreads(max: number, doneLabel: string): Promise<GmailThreadSummary[]>;
  ensureLabel(name: string): Promise<string>;
  threadLabelIds(threadId: string): Promise<string[]>;
  modifyThread(threadId: string, add: string[], remove: string[]): Promise<void>;
  createDraft(input: DraftInput): Promise<{ id: string }>;
  deleteDraft(draftId: string): Promise<void>;
}

/** "Dana Kim <dana@x.com>" -> { name, email } */
export function parseAddress(value: string): { name: string; email: string } {
  const m = value.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  if (m) return { name: (m[1] || m[2] || "").trim(), email: (m[2] ?? "").trim().toLowerCase() };
  const email = value.trim().toLowerCase();
  return { name: email, email };
}

function splitAddresses(value: string | undefined | null): string[] {
  if (!value) return [];
  return value
    .split(",")
    .map((v) => parseAddress(v).email)
    .filter(Boolean);
}

/** Gmail search name of a user label: "Kairo/Done" -> "kairo-done". */
export function labelQueryName(label: string): string {
  return label.toLowerCase().replace(/[\s/]+/g, "-");
}

function encodeHeader(value: string): string {
  // eslint-disable-next-line no-control-regex
  return /^[\x00-\x7F]*$/.test(value) ? value : `=?UTF-8?B?${Buffer.from(value, "utf8").toString("base64")}?=`;
}

/** RFC 2822 reply, base64url-encoded for users.drafts.create. */
export function buildReplyRaw(input: DraftInput): string {
  const subject = /^re:/i.test(input.subject) ? input.subject : `Re: ${input.subject}`;
  const headers = [
    `To: ${input.to}`,
    `Subject: ${encodeHeader(subject)}`,
    ...(input.inReplyTo ? [`In-Reply-To: ${input.inReplyTo}`] : []),
    ...(input.inReplyTo || input.references
      ? [`References: ${[input.references, input.inReplyTo].filter(Boolean).join(" ")}`]
      : []),
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: 8bit",
  ];
  const message = `${headers.join("\r\n")}\r\n\r\n${input.body.replace(/\r?\n/g, "\r\n")}`;
  return Buffer.from(message, "utf8").toString("base64url");
}

/** Real Gmail via googleapis with the user's OAuth tokens. */
export class GoogleGmailApi implements GmailApi {
  private emailCache: string | null = null;
  private labelCache = new Map<string, string>();

  constructor(private readonly gmail: gmail_v1.Gmail) {}

  async profileEmail(): Promise<string> {
    if (this.emailCache) return this.emailCache;
    const res = await this.gmail.users.getProfile({ userId: "me" });
    this.emailCache = (res.data.emailAddress ?? "").toLowerCase();
    return this.emailCache;
  }

  async listCandidateThreads(max: number, doneLabel: string): Promise<GmailThreadSummary[]> {
    const me = await this.profileEmail();
    const q = `((in:inbox newer_than:7d) OR is:starred) -label:${labelQueryName(doneLabel)}`;
    const list = await this.gmail.users.threads.list({ userId: "me", q, maxResults: max });
    const out: GmailThreadSummary[] = [];
    for (const t of list.data.threads ?? []) {
      if (!t.id) continue;
      const res = await this.gmail.users.threads.get({
        userId: "me",
        id: t.id,
        format: "metadata",
        metadataHeaders: ["From", "To", "Cc", "Subject", "Message-ID", "References"],
      });
      const messages = res.data.messages ?? [];
      const first = messages[0];
      const last = messages[messages.length - 1];
      if (!first || !last) continue;
      const header = (m: gmail_v1.Schema$Message, name: string) =>
        m.payload?.headers?.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value ?? null;
      const from = parseAddress(header(last, "From") ?? "");
      const labelIds = new Set(messages.flatMap((m) => m.labelIds ?? []));
      out.push({
        id: t.id,
        subject: header(first, "Subject") ?? "(no subject)",
        fromName: from.name,
        fromEmail: from.email,
        recipients: [...splitAddresses(header(last, "To")), ...splitAddresses(header(last, "Cc"))],
        lastFromMe: from.email === me || (last.labelIds ?? []).includes("SENT"),
        starred: labelIds.has("STARRED"),
        inInbox: labelIds.has("INBOX"),
        receivedAt: new Date(Number(last.internalDate ?? Date.now())),
        messageId: header(last, "Message-ID"),
        references: header(last, "References"),
        snippet: last.snippet ?? "",
      });
    }
    return out;
  }

  async ensureLabel(name: string): Promise<string> {
    const cached = this.labelCache.get(name);
    if (cached) return cached;
    const labels = await this.gmail.users.labels.list({ userId: "me" });
    let id = labels.data.labels?.find((l) => l.name === name)?.id ?? null;
    if (!id) {
      const created = await this.gmail.users.labels.create({
        userId: "me",
        requestBody: { name, labelListVisibility: "labelShow", messageListVisibility: "show" },
      });
      id = created.data.id ?? null;
    }
    if (!id) throw new ConnectorError("gmail", `Could not create label ${name}`);
    this.labelCache.set(name, id);
    return id;
  }

  async threadLabelIds(threadId: string): Promise<string[]> {
    const res = await this.gmail.users.threads.get({ userId: "me", id: threadId, format: "minimal" });
    return [...new Set((res.data.messages ?? []).flatMap((m) => m.labelIds ?? []))];
  }

  async modifyThread(threadId: string, add: string[], remove: string[]) {
    await this.gmail.users.threads.modify({
      userId: "me",
      id: threadId,
      requestBody: { addLabelIds: add, removeLabelIds: remove },
    });
  }

  async createDraft(input: DraftInput) {
    const res = await this.gmail.users.drafts.create({
      userId: "me",
      requestBody: { message: { threadId: input.threadId, raw: buildReplyRaw(input) } },
    });
    if (!res.data.id) throw new ConnectorError("gmail", "Gmail did not return a draft id");
    return { id: res.data.id };
  }

  async deleteDraft(draftId: string) {
    await this.gmail.users.drafts.delete({ userId: "me", id: draftId });
  }
}

interface GmailMeta {
  fromName?: string;
  fromEmail?: string;
  subject?: string;
  messageId?: string | null;
  references?: string | null;
  snippet?: string;
}

const SUPPORTED: ActionType[] = ["complete", "draft_email_reply"];

export class GmailConnector implements Connector {
  readonly id = "gmail" as const;
  readonly name = INTEGRATION_TEXT.gmail.name;
  readonly reads = INTEGRATION_TEXT.gmail.reads;
  readonly writes = INTEGRATION_TEXT.gmail.writes;

  /**
   * @param apiOrAuth mock: a fixed GmailApi. real: the OAuth helper (the API exists once the user consented).
   */
  constructor(
    private readonly source: { api: GmailApi } | { oauth: GoogleOAuth } | null,
    readonly mode: ConnectorMode,
    private readonly opts: { doneLabel: string; maxThreads: number; now: () => Date },
  ) {}

  private async api(): Promise<GmailApi | null> {
    if (!this.source) return null;
    if ("api" in this.source) return this.source.api;
    const client = await this.source.oauth.authorizedClient();
    return client ? new GoogleGmailApi(google.gmail({ version: "v1", auth: client })) : null;
  }

  private async requireApi(): Promise<GmailApi> {
    const api = await this.api();
    if (!api) throw new ConnectorError("gmail", "Gmail is not connected. Connect it on the Connect page.");
    return api;
  }

  async status(): Promise<ConnectorStatus> {
    if (this.mode === "off" || !this.source) {
      return {
        status: "not_connected",
        detail: "Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to apps/api/.env (see docs/SETUP.md).",
      };
    }
    if (this.mode === "mock") return { status: "mock", detail: "you@example.com (mock inbox)" };
    if ("oauth" in this.source) {
      if (!(await this.source.oauth.hasTokens())) return { status: "not_connected", detail: "Click Connect to sign in with Google." };
      return { status: "connected", detail: (await this.source.oauth.storedEmail()) ?? "Signed in" };
    }
    return { status: "connected", detail: null };
  }

  async listTasks(): Promise<RemoteTask[]> {
    if (this.mode === "off") return [];
    const api = await this.api();
    if (!api) return [];
    const me = await api.profileEmail();
    const threads = await api.listCandidateThreads(this.opts.maxThreads, this.opts.doneLabel);
    return threads
      .filter((t) => t.starred || (t.inInbox && !t.lastFromMe && t.recipients.includes(me)))
      .map((t) => ({
        id: `gmail:${t.id}`,
        source: "gmail" as const,
        externalId: t.id,
        ref: `From: ${t.fromName}`,
        title: t.subject,
        url: gmailThreadUrl(t.id),
        state: "open" as const,
        sourceStatus: t.starred ? "Starred" : "Inbox",
        dueAt: null,
        sourceUpdatedAt: t.receivedAt,
        meta: {
          fromName: t.fromName,
          fromEmail: t.fromEmail,
          subject: t.subject,
          messageId: t.messageId,
          references: t.references,
          snippet: t.snippet,
        } satisfies GmailMeta,
      }));
  }

  supports(type: ActionType): boolean {
    return SUPPORTED.includes(type);
  }

  async apply(action: PlannedAction, task: TaskRow, ctx: ConnectorContext): Promise<ApplyOutcome> {
    const api = await this.requireApi();
    const meta = (task.meta ? JSON.parse(task.meta) : {}) as GmailMeta;
    const who = meta.fromName ?? task.ref.replace(/^From:\s*/, "");
    switch (action.type) {
      case "complete": {
        const labelId = await api.ensureLabel(this.opts.doneLabel);
        const before = await api.threadLabelIds(task.externalId);
        await api.modifyThread(task.externalId, [labelId], ["INBOX"]);
        return {
          message: `Email from ${who} labelled ${this.opts.doneLabel} and archived`,
          undoable: true,
          remotePrevious: { hadInbox: before.includes("INBOX"), hadDoneLabel: before.includes(labelId) },
          undoData: { labelId },
          taskPatch: { state: "done", completedAt: this.opts.now() },
        };
      }
      case "draft_email_reply": {
        if (!meta.fromEmail) throw new ConnectorError("gmail", "Cannot tell who to reply to on this thread");
        const body = action.emailBody?.trim() || defaultReplyBody(who, ctx.displayName);
        const draft = await api.createDraft({
          threadId: task.externalId,
          to: meta.fromName && meta.fromName !== meta.fromEmail ? `${meta.fromName} <${meta.fromEmail}>` : meta.fromEmail,
          subject: meta.subject ?? task.title,
          inReplyTo: meta.messageId ?? null,
          references: meta.references ?? null,
          body,
        });
        return {
          message: `Draft reply to ${who} saved in Gmail (not sent)`,
          undoable: true,
          undoData: { draftId: draft.id },
          taskPatch: { localNote: "Draft reply ready in Gmail" },
        };
      }
      default:
        throw new ConnectorError("gmail", `Gmail does not support ${action.type}`);
    }
  }

  async undo(req: UndoRequest): Promise<void> {
    const api = await this.requireApi();
    const prev = (req.remotePrevious ?? {}) as { hadInbox?: boolean; hadDoneLabel?: boolean };
    const data = (req.undoData ?? {}) as { labelId?: string; draftId?: string };
    if (req.action.type === "complete") {
      await api.modifyThread(
        req.task.externalId,
        prev.hadInbox === false ? [] : ["INBOX"],
        data.labelId && !prev.hadDoneLabel ? [data.labelId] : [],
      );
    } else if (req.action.type === "draft_email_reply" && data.draftId) {
      await api.deleteDraft(data.draftId);
    }
  }

  async connect(): Promise<{ authUrl: string | null }> {
    if (this.mode !== "real" || !this.source || !("oauth" in this.source)) return { authUrl: null };
    return { authUrl: this.source.oauth.authUrl() };
  }

  async disconnect(): Promise<void> {
    if (this.source && "oauth" in this.source) {
      try {
        await this.source.oauth.revoke();
      } catch (err) {
        throw new ConnectorError("gmail", `Could not remove Gmail tokens: ${errorMessage(err)}`);
      }
    }
  }
}

export function defaultReplyBody(toName: string, myName: string): string {
  const first = toName.split(/\s+/)[0] ?? toName;
  return `Hi ${first},\n\nThanks for your message. I'll get back to you shortly.\n\nBest,\n${myName}`;
}
