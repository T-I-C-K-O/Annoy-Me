import type { ActionType, PlannedAction } from "@kairo/shared";
import type { Task as TaskRow } from "@prisma/client";
import { ConnectorError, errorMessage } from "../lib/errors.js";
import { dueAtFromYmd, formatYmdShort } from "../lib/time.js";
import { adfDoc, findDoneTransition, findTransition, jiraState, type JiraTransition } from "./jiraShared.js";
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

export interface JiraIssue {
  key: string;
  fields: {
    summary: string;
    status: { name: string; statusCategory?: { key: string } };
    duedate: string | null;
    updated: string | null;
    labels: string[];
  };
}

/** The slice of Jira Cloud REST v3 Kairo uses. Real: HttpJiraApi. Mock: MockJiraApi. */
export interface JiraApi {
  readonly site: string;
  myself(): Promise<{ displayName: string; emailAddress: string | null }>;
  search(jql: string): Promise<JiraIssue[]>;
  getIssue(key: string): Promise<JiraIssue>;
  getTransitions(key: string): Promise<JiraTransition[]>;
  transition(key: string, transitionId: string): Promise<void>;
  addComment(key: string, text: string): Promise<{ id: string }>;
  deleteComment(key: string, commentId: string): Promise<void>;
  setDueDate(key: string, duedate: string | null): Promise<void>;
  updateLabels(key: string, change: { add?: string[]; remove?: string[] }): Promise<void>;
}

const ISSUE_FIELDS = ["summary", "status", "duedate", "updated", "labels"];

/** Jira Cloud REST v3 with email + API token (basic auth). */
export class HttpJiraApi implements JiraApi {
  private readonly auth: string;

  constructor(
    readonly site: string,
    email: string,
    apiToken: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    this.auth = "Basic " + Buffer.from(`${email}:${apiToken}`).toString("base64");
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await this.fetchImpl(`${this.site}${path}`, {
      method,
      headers: {
        Authorization: this.auth,
        Accept: "application/json",
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) {
      let detail = "";
      try {
        const data = (await res.json()) as { errorMessages?: string[]; errors?: Record<string, string> };
        detail = [...(data.errorMessages ?? []), ...Object.values(data.errors ?? {})].join("; ");
      } catch {
        /* body was not JSON */
      }
      throw new ConnectorError("jira", `Jira ${method} ${path} failed (${res.status})${detail ? `: ${detail}` : ""}`, res.status);
    }
    if (res.status === 204) return undefined as T;
    const text = await res.text();
    return (text ? JSON.parse(text) : undefined) as T;
  }

  async myself() {
    const me = await this.request<{ displayName: string; emailAddress?: string }>("GET", "/rest/api/3/myself");
    return { displayName: me.displayName, emailAddress: me.emailAddress ?? null };
  }

  async search(jql: string): Promise<JiraIssue[]> {
    const issues: JiraIssue[] = [];
    let nextPageToken: string | undefined;
    for (let page = 0; page < 5; page++) {
      const data = await this.request<{ issues: JiraIssue[]; nextPageToken?: string; isLast?: boolean }>(
        "POST",
        "/rest/api/3/search/jql",
        { jql, fields: ISSUE_FIELDS, maxResults: 100, ...(nextPageToken ? { nextPageToken } : {}) },
      );
      issues.push(...(data.issues ?? []));
      if (!data.nextPageToken || data.isLast) break;
      nextPageToken = data.nextPageToken;
    }
    return issues;
  }

  getIssue(key: string) {
    return this.request<JiraIssue>("GET", `/rest/api/3/issue/${encodeURIComponent(key)}?fields=${ISSUE_FIELDS.join(",")}`);
  }

  async getTransitions(key: string) {
    const data = await this.request<{ transitions: JiraTransition[] }>(
      "GET",
      `/rest/api/3/issue/${encodeURIComponent(key)}/transitions`,
    );
    return data.transitions ?? [];
  }

  async transition(key: string, transitionId: string) {
    await this.request("POST", `/rest/api/3/issue/${encodeURIComponent(key)}/transitions`, {
      transition: { id: transitionId },
    });
  }

  async addComment(key: string, text: string) {
    const data = await this.request<{ id: string }>("POST", `/rest/api/3/issue/${encodeURIComponent(key)}/comment`, {
      body: adfDoc(text),
    });
    return { id: data.id };
  }

  async deleteComment(key: string, commentId: string) {
    await this.request("DELETE", `/rest/api/3/issue/${encodeURIComponent(key)}/comment/${encodeURIComponent(commentId)}`);
  }

  async setDueDate(key: string, duedate: string | null) {
    await this.request("PUT", `/rest/api/3/issue/${encodeURIComponent(key)}`, { fields: { duedate } });
  }

  async updateLabels(key: string, change: { add?: string[]; remove?: string[] }) {
    const ops = [...(change.add ?? []).map((l) => ({ add: l })), ...(change.remove ?? []).map((l) => ({ remove: l }))];
    if (ops.length === 0) return;
    await this.request("PUT", `/rest/api/3/issue/${encodeURIComponent(key)}`, { update: { labels: ops } });
  }
}

const SUPPORTED: ActionType[] = ["complete", "set_status", "comment", "set_due_date", "mark_blocked"];

interface StatusPrevious {
  status: string;
}

export class JiraConnector implements Connector {
  readonly id = "jira" as const;
  readonly name = INTEGRATION_TEXT.jira.name;
  readonly reads = INTEGRATION_TEXT.jira.reads;
  readonly writes = INTEGRATION_TEXT.jira.writes;

  constructor(
    private readonly api: JiraApi | null,
    readonly mode: ConnectorMode,
    private readonly opts: { jql: string; blockedLabel: string; now: () => Date },
  ) {}

  private client(): JiraApi {
    if (!this.api) throw new ConnectorError("jira", "Jira is not configured. Add JIRA_BASE_URL, JIRA_EMAIL and JIRA_API_TOKEN.");
    return this.api;
  }

  async status(): Promise<ConnectorStatus> {
    if (this.mode === "off" || !this.api) {
      return { status: "not_connected", detail: "Add JIRA_BASE_URL, JIRA_EMAIL and JIRA_API_TOKEN to apps/api/.env (see docs/SETUP.md)." };
    }
    if (this.mode === "mock") return { status: "mock", detail: `Mock site ${this.api.site}` };
    try {
      const me = await this.api.myself();
      return { status: "connected", detail: `${this.api.site.replace(/^https?:\/\//, "")} as ${me.emailAddress ?? me.displayName}` };
    } catch (err) {
      return { status: "error", detail: errorMessage(err) };
    }
  }

  toRemote(issue: JiraIssue, tz: string): RemoteTask {
    const f = issue.fields;
    const labels = f.labels ?? [];
    return {
      id: `jira:${issue.key}`,
      source: "jira",
      externalId: issue.key,
      ref: issue.key,
      title: f.summary,
      url: `${this.client().site}/browse/${issue.key}`,
      state: jiraState(f.status.name, f.status.statusCategory?.key ?? "new", labels, this.opts.blockedLabel),
      sourceStatus: f.status.name,
      dueAt: f.duedate ? dueAtFromYmd(f.duedate, tz) : null,
      sourceUpdatedAt: f.updated ? new Date(f.updated) : null,
      meta: { labels },
    };
  }

  async listTasks(ctx: ConnectorContext): Promise<RemoteTask[]> {
    if (this.mode === "off" || !this.api) return [];
    const issues = await this.api.search(this.opts.jql);
    return issues.map((i) => this.toRemote(i, ctx.timezone));
  }

  supports(type: ActionType): boolean {
    return SUPPORTED.includes(type);
  }

  private async transitionTo(key: string, status: string): Promise<{ from: string; to: string; category: string }> {
    const api = this.client();
    const issue = await api.getIssue(key);
    const from = issue.fields.status.name;
    const transitions = await api.getTransitions(key);
    const t = status === "__done__" ? findDoneTransition(transitions) : findTransition(transitions, status);
    if (!t) {
      const names = transitions.map((x) => x.to.name).join(", ") || "none";
      throw new ConnectorError("jira", `${key} cannot move to "${status === "__done__" ? "Done" : status}". Available: ${names}`);
    }
    await api.transition(key, t.id);
    return { from, to: t.to.name, category: t.to.statusCategory?.key ?? "indeterminate" };
  }

  async apply(action: PlannedAction, task: TaskRow, ctx: ConnectorContext): Promise<ApplyOutcome> {
    const api = this.client();
    const key = task.externalId;
    const now = this.opts.now();
    switch (action.type) {
      case "complete": {
        const r = await this.transitionTo(key, "__done__");
        const c = action.comment?.trim() ? await api.addComment(key, action.comment.trim()) : null;
        return {
          message: c ? `${key} moved to ${r.to} and comment added` : `${key} moved to ${r.to}`,
          undoable: true,
          remotePrevious: { status: r.from } satisfies StatusPrevious,
          undoData: c ? { commentId: c.id } : undefined,
          taskPatch: { state: "done", sourceStatus: r.to, completedAt: now },
        };
      }
      case "set_status": {
        if (!action.status) throw new ConnectorError("jira", "No status given");
        const r = await this.transitionTo(key, action.status);
        const labels = ((await api.getIssue(key)).fields.labels ?? []) as string[];
        const state = jiraState(r.to, r.category, labels, this.opts.blockedLabel);
        return {
          message: `${key} moved to ${r.to}`,
          undoable: true,
          remotePrevious: { status: r.from } satisfies StatusPrevious,
          taskPatch: { state, sourceStatus: r.to, completedAt: state === "done" ? now : null },
        };
      }
      case "comment": {
        const text = action.comment?.trim();
        if (!text) throw new ConnectorError("jira", "Empty comment");
        const c = await api.addComment(key, text);
        return { message: `Comment added to ${key}`, undoable: true, undoData: { commentId: c.id }, taskPatch: {} };
      }
      case "set_due_date": {
        if (!action.dueDate) throw new ConnectorError("jira", "No due date given");
        const issue = await api.getIssue(key);
        await api.setDueDate(key, action.dueDate);
        return {
          message: `${key} due date moved to ${formatYmdShort(action.dueDate)}`,
          undoable: true,
          remotePrevious: { duedate: issue.fields.duedate },
          taskPatch: { dueAt: dueAtFromYmd(action.dueDate, ctx.timezone) },
        };
      }
      case "mark_blocked": {
        const issue = await api.getIssue(key);
        const hadLabel = (issue.fields.labels ?? []).some((l) => l.toLowerCase() === this.opts.blockedLabel.toLowerCase());
        if (!hadLabel) await api.updateLabels(key, { add: [this.opts.blockedLabel] });
        const reason = action.comment?.trim() || "Blocked.";
        const text = /^blocked/i.test(reason) ? reason : `Blocked: ${reason}`;
        const c = await api.addComment(key, text);
        return {
          message: `${key} flagged as blocked and comment added`,
          undoable: true,
          undoData: { commentId: c.id, labelAdded: !hadLabel },
          taskPatch: { state: "blocked", localNote: text },
        };
      }
      default:
        throw new ConnectorError("jira", `Jira does not support ${action.type}`);
    }
  }

  async undo(req: UndoRequest): Promise<void> {
    const api = this.client();
    const key = req.task.externalId;
    const prev = (req.remotePrevious ?? {}) as Partial<StatusPrevious> & { duedate?: string | null };
    const data = (req.undoData ?? {}) as { commentId?: string; labelAdded?: boolean };
    switch (req.action.type) {
      case "complete":
      case "set_status": {
        if (data.commentId) await api.deleteComment(key, data.commentId);
        if (prev.status) await this.transitionTo(key, prev.status);
        return;
      }
      case "comment":
        if (data.commentId) await api.deleteComment(key, data.commentId);
        return;
      case "set_due_date":
        await api.setDueDate(key, prev.duedate ?? null);
        return;
      case "mark_blocked":
        if (data.commentId) await api.deleteComment(key, data.commentId);
        if (data.labelAdded) await api.updateLabels(key, { remove: [this.opts.blockedLabel] });
        return;
      default:
        return;
    }
  }

  async connect() {
    return { authUrl: null };
  }

  async disconnect() {
    /* Credentials live in .env; disconnecting only stops Kairo from using them. */
  }
}
