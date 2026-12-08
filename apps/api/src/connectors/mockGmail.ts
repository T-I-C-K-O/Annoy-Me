import type { Task as TaskRow } from "@prisma/client";
import { ConnectorError } from "../lib/errors.js";
import type { DraftInput, GmailApi, GmailThreadSummary } from "./gmail.js";
import { seedGmailThreads, type MockGmailThread } from "./mockData.js";
import type { MockWrite } from "./types.js";

const ME = "you@example.com";

/** In-memory Gmail: same surface as GoogleGmailApi, records every write. Never sends. */
export class MockGmailApi implements GmailApi {
  threads: MockGmailThread[];
  readonly writes: MockWrite[] = [];
  private nextDraft = 1;

  constructor(
    private readonly now: () => Date,
    tz: string,
  ) {
    this.threads = seedGmailThreads(now(), tz);
  }

  hydrate(rows: TaskRow[]) {
    const gmailRows = rows.filter((r) => r.source === "gmail");
    if (gmailRows.length === 0) return;
    this.threads = gmailRows.map((r) => {
      const meta = (r.meta ? JSON.parse(r.meta) : {}) as Record<string, string | undefined>;
      const labels = r.state === "done" ? ["Kairo/Done"] : ["INBOX"];
      if (r.sourceStatus === "Starred") labels.push("STARRED");
      return {
        id: r.externalId,
        subject: meta.subject ?? r.title,
        fromName: meta.fromName ?? r.ref.replace(/^From:\s*/, ""),
        fromEmail: meta.fromEmail ?? "someone@example.com",
        snippet: meta.snippet ?? "",
        receivedAt: r.sourceUpdatedAt ?? r.updatedAt,
        labels,
        messageId: meta.messageId ?? `<${r.externalId}@example.com>`,
        drafts: [],
      };
    });
  }

  private record(op: string, target: string, payload: unknown) {
    this.writes.push({ at: this.now().toISOString(), source: "gmail", op, target, payload });
  }

  private find(id: string): MockGmailThread {
    const t = this.threads.find((x) => x.id === id);
    if (!t) throw new ConnectorError("gmail", `Thread ${id} does not exist`, 404);
    return t;
  }

  async profileEmail() {
    return ME;
  }

  async listCandidateThreads(max: number, doneLabel: string): Promise<GmailThreadSummary[]> {
    return this.threads
      .filter((t) => (t.labels.includes("INBOX") || t.labels.includes("STARRED")) && !t.labels.includes(doneLabel))
      .slice(0, max)
      .map((t) => ({
        id: t.id,
        subject: t.subject,
        fromName: t.fromName,
        fromEmail: t.fromEmail,
        recipients: [ME],
        lastFromMe: false,
        starred: t.labels.includes("STARRED"),
        inInbox: t.labels.includes("INBOX"),
        receivedAt: t.receivedAt,
        messageId: t.messageId,
        references: null,
        snippet: t.snippet,
      }));
  }

  async ensureLabel(name: string) {
    return name;
  }

  async threadLabelIds(threadId: string) {
    return [...this.find(threadId).labels];
  }

  async modifyThread(threadId: string, add: string[], remove: string[]) {
    const t = this.find(threadId);
    t.labels = t.labels.filter((l) => !remove.includes(l));
    for (const l of add) if (!t.labels.includes(l)) t.labels.push(l);
    this.record("thread.modify", threadId, { add, remove });
  }

  async createDraft(input: DraftInput) {
    const t = this.find(input.threadId);
    const id = `r-mock-draft-${this.nextDraft++}`;
    t.drafts.push({ id, body: input.body });
    this.record("draft.create", input.threadId, { id, to: input.to, subject: input.subject, body: input.body });
    return { id };
  }

  async deleteDraft(draftId: string) {
    for (const t of this.threads) t.drafts = t.drafts.filter((d) => d.id !== draftId);
    this.record("draft.delete", draftId, { id: draftId });
  }
}
