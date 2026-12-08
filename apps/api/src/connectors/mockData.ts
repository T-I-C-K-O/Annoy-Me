import { addDaysYmd, dueAtFromYmd, ymdInTz, zonedToUtc } from "../lib/time.js";
import type { RemoteTask } from "./types.js";

const MOCK_JIRA_SITE = "https://example.atlassian.net";

export interface MockJiraIssue {
  key: string;
  summary: string;
  status: string;
  category: "new" | "indeterminate" | "done";
  labels: string[];
  duedate: string | null; // YYYY-MM-DD
  updated: Date;
  comments: { id: string; text: string }[];
}

export interface MockGmailThread {
  id: string;
  subject: string;
  fromName: string;
  fromEmail: string;
  snippet: string;
  receivedAt: Date;
  labels: string[]; // "INBOX", "STARRED", "Kairo/Done"
  messageId: string;
  drafts: { id: string; body: string }[];
}

/** Workflow of the mock Jira project (status -> category). */
export const MOCK_JIRA_STATUSES: Record<string, "new" | "indeterminate" | "done"> = {
  "To Do": "new",
  "In Progress": "indeterminate",
  "In Review": "indeterminate",
  "Waiting for Support": "indeterminate",
  QA: "indeterminate",
  Done: "done",
};

/** Realistic seed issues, dated relative to "now" in the user's timezone. */
export function seedJiraIssues(now: Date, tz: string): MockJiraIssue[] {
  const today = ymdInTz(now, tz);
  const daysAgo = (n: number, hhmm = "10:30") => zonedToUtc(addDaysYmd(today, -n), hhmm, tz);
  return [
    {
      key: "PAY-318",
      summary: "Payment API returns 500 on partial refunds",
      status: "In Progress",
      category: "indeterminate",
      labels: ["payments"],
      duedate: addDaysYmd(today, -1),
      updated: daysAgo(3),
      comments: [],
    },
    {
      key: "AUTH-142",
      summary: "Fix login redirect loop after SSO sign-in",
      status: "In Review",
      category: "indeterminate",
      labels: ["auth"],
      duedate: today,
      updated: daysAgo(1),
      comments: [],
    },
    {
      key: "AUTH-151",
      summary: "Add rate limiting to the password reset endpoint",
      status: "To Do",
      category: "new",
      labels: ["auth", "security"],
      duedate: addDaysYmd(today, 2),
      updated: daysAgo(2),
      comments: [],
    },
    {
      key: "WEB-77",
      summary: "Update onboarding copy for the new pricing page",
      status: "To Do",
      category: "new",
      labels: [],
      duedate: addDaysYmd(today, 5),
      updated: daysAgo(4),
      comments: [],
    },
    {
      key: "OPS-42",
      summary: "Rotate staging database credentials",
      status: "Waiting for Support",
      category: "indeterminate",
      labels: ["ops"],
      duedate: addDaysYmd(today, 3),
      updated: daysAgo(2),
      comments: [],
    },
  ];
}

export function seedGmailThreads(now: Date, tz: string): MockGmailThread[] {
  const today = ymdInTz(now, tz);
  const at = (daysAgo: number, hhmm: string) => zonedToUtc(addDaysYmd(today, -daysAgo), hhmm, tz);
  return [
    {
      id: "18c2f0a9b7e4d001",
      subject: "Invoice 4471: payment terms for Q1",
      fromName: "Northwind vendor support",
      fromEmail: "support@northwind.example",
      snippet: "Could you confirm whether we can move invoice 4471 to net-45 for Q1?",
      receivedAt: at(2, "11:05"),
      labels: ["INBOX"],
      messageId: "<invoice-4471.q1@northwind.example>",
      drafts: [],
    },
    {
      id: "18c2f0a9b7e4d002",
      subject: "Can you review the Q1 roadmap draft?",
      fromName: "Dana Kim",
      fromEmail: "dana.kim@example.com",
      snippet: "I left two open questions in the doc, mostly about the auth work. Thoughts by Thursday?",
      receivedAt: at(1, "16:40"),
      labels: ["INBOX", "STARRED"],
      messageId: "<roadmap-q1.draft@example.com>",
      drafts: [],
    },
    {
      id: "18c2f0a9b7e4d003",
      subject: "Contract renewal: signature needed",
      fromName: "Marco from Legal",
      fromEmail: "marco.legal@example.com",
      snippet: "The renewal is ready for your signature. Anything you want changed before I send it out?",
      receivedAt: at(0, "08:15"),
      labels: ["INBOX"],
      messageId: "<renewal-2027@example.com>",
      drafts: [],
    },
  ];
}

export function jiraIssueUrl(key: string, site = MOCK_JIRA_SITE): string {
  return `${site}/browse/${key}`;
}

export function gmailThreadUrl(threadId: string): string {
  return `https://mail.google.com/mail/u/0/#inbox/${threadId}`;
}

export function mockJiraToRemote(issue: MockJiraIssue, tz: string, blockedLabel: string, state: RemoteTask["state"]): RemoteTask {
  return {
    id: `jira:${issue.key}`,
    source: "jira",
    externalId: issue.key,
    ref: issue.key,
    title: issue.summary,
    url: jiraIssueUrl(issue.key),
    state,
    sourceStatus: issue.status,
    dueAt: issue.duedate ? dueAtFromYmd(issue.duedate, tz) : null,
    sourceUpdatedAt: issue.updated,
    meta: { labels: issue.labels, blockedLabel },
  };
}

export function mockGmailToRemote(thread: MockGmailThread): RemoteTask {
  return {
    id: `gmail:${thread.id}`,
    source: "gmail",
    externalId: thread.id,
    ref: `From: ${thread.fromName}`,
    title: thread.subject,
    url: gmailThreadUrl(thread.id),
    state: "open",
    sourceStatus: thread.labels.includes("STARRED") ? "Starred" : "Inbox",
    dueAt: null,
    sourceUpdatedAt: thread.receivedAt,
    meta: {
      fromName: thread.fromName,
      fromEmail: thread.fromEmail,
      subject: thread.subject,
      messageId: thread.messageId,
      snippet: thread.snippet,
    },
  };
}
