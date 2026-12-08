import type { Task as TaskRow } from "@prisma/client";
import { ConnectorError } from "../lib/errors.js";
import { ymdInTz } from "../lib/time.js";
import type { JiraApi, JiraIssue } from "./jira.js";
import type { JiraTransition } from "./jiraShared.js";
import { MOCK_JIRA_STATUSES, seedJiraIssues, type MockJiraIssue } from "./mockData.js";
import type { MockWrite } from "./types.js";

/** In-memory Jira: same surface as HttpJiraApi, records every write. */
export class MockJiraApi implements JiraApi {
  readonly site = "https://example.atlassian.net";
  issues: MockJiraIssue[];
  readonly writes: MockWrite[] = [];
  private nextComment = 10_001;

  constructor(
    private readonly now: () => Date,
    tz: string,
  ) {
    this.issues = seedJiraIssues(now(), tz);
  }

  /** Replace the seed with what the database already knows (keeps state across restarts). */
  hydrate(rows: TaskRow[], tz: string) {
    const jiraRows = rows.filter((r) => r.source === "jira");
    if (jiraRows.length === 0) return;
    this.issues = jiraRows.map((r) => {
      const meta = r.meta ? (JSON.parse(r.meta) as { labels?: string[] }) : {};
      const status = r.sourceStatus ?? (r.state === "done" ? "Done" : "To Do");
      const labels = [...(meta.labels ?? [])];
      if (r.state === "blocked" && !labels.includes("blocked")) labels.push("blocked");
      return {
        key: r.externalId,
        summary: r.title,
        status,
        category: MOCK_JIRA_STATUSES[status] ?? (r.state === "done" ? "done" : "indeterminate"),
        labels,
        duedate: r.dueAt ? ymdInTz(r.dueAt, tz) : null,
        updated: r.sourceUpdatedAt ?? r.updatedAt,
        comments: [],
      };
    });
  }

  private record(op: string, target: string, payload: unknown) {
    this.writes.push({ at: this.now().toISOString(), source: "jira", op, target, payload });
  }

  private find(key: string): MockJiraIssue {
    const issue = this.issues.find((i) => i.key.toLowerCase() === key.toLowerCase());
    if (!issue) throw new ConnectorError("jira", `Issue ${key} does not exist`, 404);
    return issue;
  }

  private toIssue(i: MockJiraIssue): JiraIssue {
    return {
      key: i.key,
      fields: {
        summary: i.summary,
        status: { name: i.status, statusCategory: { key: i.category } },
        duedate: i.duedate,
        updated: i.updated.toISOString(),
        labels: [...i.labels],
      },
    };
  }

  async myself() {
    return { displayName: "Mock User", emailAddress: "you@example.com" };
  }

  async search(_jql: string) {
    return this.issues.filter((i) => i.category !== "done").map((i) => this.toIssue(i));
  }

  async getIssue(key: string) {
    return this.toIssue(this.find(key));
  }

  async getTransitions(key: string): Promise<JiraTransition[]> {
    const issue = this.find(key);
    return Object.entries(MOCK_JIRA_STATUSES)
      .filter(([name]) => name !== issue.status)
      .map(([name, category]) => ({
        id: name.toLowerCase().replace(/\s+/g, "-"),
        name: name === "Done" ? "Done" : `Move to ${name}`,
        to: { name, statusCategory: { key: category } },
      }));
  }

  async transition(key: string, transitionId: string) {
    const issue = this.find(key);
    const target = Object.keys(MOCK_JIRA_STATUSES).find((n) => n.toLowerCase().replace(/\s+/g, "-") === transitionId);
    if (!target) throw new ConnectorError("jira", `Unknown transition ${transitionId}`, 400);
    this.record("transition", key, { from: issue.status, to: target });
    issue.status = target;
    issue.category = MOCK_JIRA_STATUSES[target]!;
    issue.updated = this.now();
  }

  async addComment(key: string, text: string) {
    const issue = this.find(key);
    const id = String(this.nextComment++);
    issue.comments.push({ id, text });
    issue.updated = this.now();
    this.record("comment.add", key, { id, text });
    return { id };
  }

  async deleteComment(key: string, commentId: string) {
    const issue = this.find(key);
    issue.comments = issue.comments.filter((c) => c.id !== commentId);
    this.record("comment.delete", key, { id: commentId });
  }

  async setDueDate(key: string, duedate: string | null) {
    const issue = this.find(key);
    this.record("duedate.set", key, { from: issue.duedate, to: duedate });
    issue.duedate = duedate;
    issue.updated = this.now();
  }

  async updateLabels(key: string, change: { add?: string[]; remove?: string[] }) {
    const issue = this.find(key);
    const remove = new Set((change.remove ?? []).map((l) => l.toLowerCase()));
    issue.labels = issue.labels.filter((l) => !remove.has(l.toLowerCase()));
    for (const l of change.add ?? []) if (!issue.labels.includes(l)) issue.labels.push(l);
    issue.updated = this.now();
    this.record("labels.update", key, change);
  }
}
