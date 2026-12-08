import type { PlannedAction, UpdatePlan } from "@kairo/shared";
import { addDaysYmd, formatYmdShort, zonedToUtc } from "../lib/time.js";
import { parseDatePhrase, parseTimePhrase } from "./dates.js";
import type { ParseOutcome, ParserInput, ParserTask, UpdateParser } from "./types.js";

/**
 * Keyword parser used when KAIRO_AI=rules (and as the fallback when Claude is unavailable).
 * Produces the same UpdatePlan shape as the Claude parser for simple messages:
 * "done/fixed/merged" -> complete, "blocked" -> mark_blocked, "move to Thursday" -> set_due_date,
 * "reply/tell <name> ..." -> draft_email_reply, "snooze to 11:00" -> snooze,
 * "move to In Review" / "started" -> set_status, "note: ..." -> comment.
 */

const STOPWORDS = new Set(
  (
    "a an the to of on for in into at by with from and or but also then plus this that these those it its it's is are was were be been being " +
    "i me my we our us you your he she they them him her his their please just now still already yet ok okay so as up out about " +
    "will would should could can can't won't don't didn't isn't not no yes all some any back again need needs want wants wanted " +
    "has have had do does did done finished fixed merged completed complete shipped resolved closed deployed handled sorted wrapped " +
    "taken care replied answered archive archived signed approved paid blocked blocker stuck waiting wait move moved moving push pushed " +
    "postpone postponed reschedule rescheduled shift delay delayed due deadline until till extend extended slip slipped change set put " +
    "mark reply respond tell let know get answer write snooze snoozed remind hide defer later ping comment note add started starting start " +
    "working picked picking began kicked off task tasks ticket issue email mail thread one thing re ll ve d s t m " +
    "today tomorrow tonight next week weeks day days end eod eow this coming monday tuesday wednesday thursday friday saturday sunday " +
    "mon tue tues wed weds thu thur thurs fri sat sun january february march april june july august september october november december " +
    "jan feb mar apr may jun jul aug sep sept oct nov dec am pm noon hour hours min mins minute minutes " +
    "progress review qa testing todo backlog wip going gonna think looks look good great thanks thank"
  ).split(/\s+/),
);

const REF_RE = /\b([a-z][a-z0-9]{1,9}-\d{1,6})\b/gi;
const REPLY_RE = /\b(reply|respond|write back|tell|let \w+(?: \w+)? know|get back to|answer)\b/i;
const COMMENT_RE = /\b(?:add (?:a )?)?(comment|note)\b/i;
const SNOOZE_RE = /\b(snooze|snoozed|remind me|hide|defer|later today|ping me)\b/i;
const BLOCKED_RE = /\b(blocked|stuck|waiting on|waiting for)\b/i;
const COMPLETE_RE =
  /\b(done|finished|fixed|merged|completed|complete|shipped|resolved|closed|deployed|handled|sorted|wrapped up|taken care of|replied|answered|archived?|signed|approved|paid)\b/i;
const NEGATION_RE = /\b(not|never|almost|nearly|no longer)\b|n't\b/i;
const FUTURE_RE = /\bwill\b|'ll\b|\bshould\b|\bgoing to\b|\bgonna\b|\bneeds? to\b|\bha(?:ve|s) to\b/i;
const DUE_HINT_RE =
  /\b(move|moved|push|pushed|postpone|postponed|reschedule|rescheduled|shift|delay|delayed|due|deadline|by|until|till|extend|extended|slip|slipped|change|set)\b/i;
const STATUS_EXPLICIT_RE =
  /\b(?:move|moved|set|put|change|mark|send|sent|back)\b.*?\b(?:to|in|into|as|for)\s+(in progress|in review|code review|review|to ?do|backlog|qa|testing)\b/i;
const STATUS_IMPLICIT: [RegExp, string][] = [
  [/\b(started|starting|working on|picked up|picking up|began|kicked off)\b/i, "In Progress"],
  [/\b(ready for review|up for review|pr is up|opened a pr|raised a pr|pr open|pr raised|sent for review|in review)\b/i, "In Review"],
];

function canonicalStatus(raw: string): string {
  const s = raw.toLowerCase();
  if (/progress/.test(s)) return "In Progress";
  if (/review/.test(s)) return "In Review";
  if (/to ?do|backlog/.test(s)) return "To Do";
  if (/qa|test/.test(s)) return "QA";
  return raw.replace(/\b\w/g, (c) => c.toUpperCase());
}

function normToken(w: string): string {
  if (w.length > 4 && w.endsWith("s") && !w.endsWith("ss")) return w.slice(0, -1);
  return w;
}

export function tokenize(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/[’']/g, "'")
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 2 && !STOPWORDS.has(w))
    .map(normToken);
}

function taskTokens(t: ParserTask): Set<string> {
  return new Set(tokenize(`${t.title} ${t.ref.replace(/^from:\s*/i, "")} ${t.from ?? ""}`));
}

interface TaskMatch {
  tasks: ParserTask[];
  score: number;
  /** Index in the clause just after the last word that matched the winning task. */
  endIndex: number;
}

function matchTasks(clause: string, tasks: ParserTask[]): TaskMatch {
  // 1. Explicit keys like PAY-318.
  const refs = [...clause.matchAll(REF_RE)];
  if (refs.length > 0) {
    const found: ParserTask[] = [];
    let endIndex = 0;
    for (const m of refs) {
      const t = tasks.find((x) => x.ref.toLowerCase() === m[1]!.toLowerCase());
      if (t && !found.includes(t)) {
        found.push(t);
        endIndex = Math.max(endIndex, (m.index ?? 0) + m[0].length);
      }
    }
    if (found.length > 0) return { tasks: found, score: 100, endIndex };
  }
  // 2. Word overlap with title, ref and sender. A key that matched no open task ("AUTH-999") must not
  // match another issue through its project prefix ("auth"), so keys are left out of the words.
  const words = tokenize(clause.replace(REF_RE, " "));
  if (words.length === 0) return { tasks: [], score: 0, endIndex: 0 };
  let best: ParserTask[] = [];
  let bestScore = 0;
  for (const t of tasks) {
    const tt = taskTokens(t);
    const score = new Set(words.filter((w) => tt.has(w))).size;
    if (score > bestScore) {
      best = [t];
      bestScore = score;
    } else if (score === bestScore && score > 0) {
      best.push(t);
    }
  }
  // End of the first run of consecutive matching words ("tell Dana Kim | the roadmap looks good").
  let endIndex = 0;
  if (best.length === 1) {
    const tt = taskTokens(best[0]!);
    let inRun = false;
    for (const m of clause.matchAll(/[A-Za-z0-9]+/g)) {
      const hit = tt.has(normToken(m[0].toLowerCase()));
      if (hit) {
        endIndex = (m.index ?? 0) + m[0].length;
        inRun = true;
      } else if (inRun) {
        break;
      }
    }
  }
  return { tasks: best, score: bestScore, endIndex };
}

/** Splits a message into clauses; a reply/comment clause keeps the rest of its sentence as the body. */
export function splitClauses(text: string): string[] {
  const out: string[] = [];
  const sentences = text
    .split(/[.!?;]+(?=\s|$)|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
  for (const sentence of sentences) {
    let parts = sentence
      .split(/\s*,\s*(?:(?:and|but|then|also|plus)\s+)?|\s+(?:and|but|also|then|plus)\s+/i)
      .map((p) => p.trim())
      .filter(Boolean);
    const bodyIdx = parts.findIndex((p) => REPLY_RE.test(p) || /\b(comment|note)\b.*:/i.test(p));
    if (bodyIdx >= 0) {
      const start = sentence.indexOf(parts[bodyIdx]!);
      parts = [...parts.slice(0, bodyIdx), sentence.slice(start).trim()];
    }
    // "PAY-318 and AUTH-142 are done": a part that is only task keys belongs to the part after it.
    const merged: string[] = [];
    let keysOnly = "";
    for (const p of parts) {
      if (/^(?:[a-z][a-z0-9]{1,9}-\d{1,6}\s*)+$/i.test(p)) {
        keysOnly += `${p} and `;
        continue;
      }
      merged.push(keysOnly + p);
      keysOnly = "";
    }
    if (keysOnly) merged.push(keysOnly.replace(/ and $/, ""));
    out.push(...merged);
  }
  return out;
}

function sentenceCase(s: string): string {
  let t = s.trim();
  if (!t) return t;
  t = t[0]!.toUpperCase() + t.slice(1);
  if (!/[.!?]$/.test(t)) t += ".";
  return t;
}

function greetingName(from: string | null): string | null {
  if (!from) return null;
  const m = from.match(/^(\w+) from /i);
  if (m) return m[1]!;
  if (/support|team|billing|info|noreply|no-reply|sales|legal|vendor/i.test(from)) return null;
  return from.split(/\s+/)[0] ?? null;
}

export function composeEmail(raw: string, from: string | null, myName: string): string | null {
  const body = raw
    .trim()
    .replace(/^[:,\-–]\s*/, "")
    .replace(/^(?:know\s+)?(?:that\s+)?/i, "")
    .replace(/^(?:back\s+)?(?:to\s+(?:them|him|her)\s+)?/i, "")
    .replace(/^[:,\-–]\s*/, "")
    .trim();
  if (body.length < 2) return null;
  const name = greetingName(from);
  return `${name ? `Hi ${name}` : "Hi"},\n\n${sentenceCase(body)}\n\nBest,\n${myName}`;
}

function blockedReason(clause: string): string {
  const m = clause.match(BLOCKED_RE);
  if (!m) return "Blocked.";
  const keyword = m[1]!.toLowerCase();
  const rest = clause
    .slice((m.index ?? 0) + m[0].length)
    .trim()
    .replace(/[.,;]+$/, "");
  if (keyword.startsWith("waiting")) return sentenceCase(`${keyword} ${rest}`.trim());
  if (!rest) return "Blocked.";
  if (/^(by|on|because|until|due to|waiting)\b/i.test(rest)) return sentenceCase(`Blocked ${rest}`);
  return sentenceCase(`Blocked: ${rest}`);
}

function action(taskId: string, type: PlannedAction["type"], fields: Partial<PlannedAction> = {}): PlannedAction {
  return { taskId, type, status: null, comment: null, dueDate: null, emailBody: null, snoozeUntil: null, ...fields };
}

function describe(a: PlannedAction, byId: Map<string, ParserTask>): string {
  const t = byId.get(a.taskId);
  const ref = t?.ref ?? a.taskId;
  const who = t?.from ?? ref.replace(/^From:\s*/i, "");
  switch (a.type) {
    case "complete":
      return `marked ${ref} done`;
    case "set_status":
      return `moved ${ref} to ${a.status}`;
    case "comment":
      return `added a comment to ${ref}`;
    case "set_due_date":
      return `moved ${ref} to ${a.dueDate ? formatYmdShort(a.dueDate) : "a new date"}`;
    case "mark_blocked":
      return `flagged ${ref} as blocked`;
    case "draft_email_reply":
      return `drafted a reply to ${who}`;
    case "snooze":
      return `snoozed ${ref}`;
  }
}

function joinList(parts: string[]): string {
  if (parts.length <= 1) return parts.join("");
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

export function summarize(actions: PlannedAction[], tasks: ParserTask[]): string {
  if (actions.length === 0) return "I couldn't match that to any of your tasks.";
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const s = joinList(actions.map((a) => describe(a, byId)));
  return s[0]!.toUpperCase() + s.slice(1) + ".";
}

function snoozeUntil(clause: string, input: ParserInput): string {
  const date = parseDatePhrase(clause, input.today);
  const time = parseTimePhrase(clause);
  if (time?.inMinutes != null) return new Date(input.now.getTime() + time.inMinutes * 60_000).toISOString();
  if (!date && !time) return zonedToUtc(addDaysYmd(input.today, 1), "09:00", input.timezone).toISOString();
  let at = zonedToUtc(date?.ymd ?? input.today, time?.hhmm ?? "09:00", input.timezone);
  if (!date && at.getTime() <= input.now.getTime()) {
    at = zonedToUtc(addDaysYmd(input.today, 1), time?.hhmm ?? "09:00", input.timezone);
  }
  return at.toISOString();
}

export function parseWithRules(input: ParserInput): UpdatePlan {
  const actions: PlannedAction[] = [];
  const unmatched: string[] = [];
  const questions: string[] = [];
  const open = input.tasks.filter((t) => t.state !== "done");
  const focus = input.focusTaskIds
    .map((id) => open.find((t) => t.id === id))
    .filter((t): t is ParserTask => Boolean(t));
  let lastTasks: ParserTask[] = [];

  const push = (a: PlannedAction) => {
    const dup = actions.some((x) => x.taskId === a.taskId && x.type === a.type);
    if (!dup) actions.push(a);
  };

  for (const clause of splitClauses(input.text)) {
    const lower = clause.toLowerCase();
    const date = parseDatePhrase(clause, input.today);
    const time = parseTimePhrase(clause);

    const isReply = REPLY_RE.test(lower);
    const commentMatch = !isReply ? lower.match(COMMENT_RE) : null;
    const isSnooze = !isReply && SNOOZE_RE.test(lower);
    const isBlocked = !isReply && !isSnooze && BLOCKED_RE.test(lower);
    const explicitStatus = !isReply && !isSnooze ? clause.match(STATUS_EXPLICIT_RE) : null;
    const implicitStatus =
      !isReply && !isSnooze && !explicitStatus ? STATUS_IMPLICIT.find(([re]) => re.test(lower))?.[1] ?? null : null;
    const status = explicitStatus ? canonicalStatus(explicitStatus[1]!) : implicitStatus;
    const completeWord = COMPLETE_RE.test(lower);
    const negated = NEGATION_RE.test(lower);
    const future = FUTURE_RE.test(lower);
    const isComplete = !isReply && !isSnooze && !isBlocked && !status && !commentMatch && completeWord && !negated && !future;
    const isDue =
      !isReply &&
      !isSnooze &&
      Boolean(date) &&
      (DUE_HINT_RE.test(lower) || (completeWord && future) || (!isBlocked && !status && !commentMatch && !completeWord));

    const hasIntent = isReply || Boolean(commentMatch) || isSnooze || isBlocked || Boolean(status) || isComplete || isDue;

    // Remove date/time/status words so they do not count as task words.
    let stripped = clause;
    if (date) stripped = stripped.replace(new RegExp(date.text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"), " ");
    if (time) stripped = stripped.replace(time.text, " ");

    const candidates = isReply ? open.filter((t) => t.source === "gmail") : open;
    const match = matchTasks(stripped, candidates);

    if (match.tasks.length > 1 && match.score < 100) {
      unmatched.push(clause);
      questions.push(`Which one did you mean in "${clause}": ${joinList(match.tasks.map((t) => `${t.ref} (${t.title})`))}?`);
      continue;
    }

    let targets: ParserTask[] = match.tasks;
    if (targets.length === 0 && hasIntent) {
      const lastUsable = lastTasks.filter((t) => candidates.includes(t));
      const focusUsable = focus.filter((t) => candidates.includes(t));
      if (lastUsable.length > 0) targets = lastUsable;
      else if (isSnooze && focusUsable.length > 0) targets = focusUsable;
      else if (focusUsable.length === 1) targets = focusUsable;
    }

    if (!hasIntent || targets.length === 0) {
      unmatched.push(clause);
      if (hasIntent) questions.push(`Which task is "${clause}" about?`);
      continue;
    }
    lastTasks = targets;

    for (const t of targets) {
      if (isReply) {
        const colon = clause.search(/:\s/); // "reply to Dana: ..." (not "10:30")
        const raw =
          colon >= 0 ? clause.slice(colon + 1) : match.endIndex > 0 ? clause.slice(match.endIndex) : clause.replace(REPLY_RE, "");
        const body = composeEmail(raw, t.from, input.displayName);
        push(action(t.id, "draft_email_reply", { emailBody: body }));
        continue;
      }
      if (isSnooze) {
        push(action(t.id, "snooze", { snoozeUntil: snoozeUntil(clause, input) }));
        continue;
      }
      if (isBlocked) push(action(t.id, "mark_blocked", { comment: blockedReason(clause) }));
      if (status) push(action(t.id, "set_status", { status }));
      if (isComplete) push(action(t.id, "complete"));
      if (isDue && date) push(action(t.id, "set_due_date", { dueDate: date.ymd }));
      if (commentMatch) {
        const idx = clause.indexOf(":");
        const thatIdx = lower.search(/\bthat\b/);
        const body = idx >= 0 ? clause.slice(idx + 1) : thatIdx >= 0 ? clause.slice(thatIdx + 4) : "";
        if (body.trim()) push(action(t.id, "comment", { comment: sentenceCase(body) }));
      }
    }
  }

  return {
    summary: summarize(actions, input.tasks),
    actions,
    unmatched,
    clarification:
      questions.length > 0
        ? questions.join(" ")
        : actions.length === 0
          ? "Which task is this about? You can name it or use its key, like PAY-318."
          : null,
  };
}

export class RulesParser implements UpdateParser {
  readonly mode = "rules" as const;
  async parse(input: ParserInput): Promise<ParseOutcome> {
    return { plan: parseWithRules(input), engine: "rules" };
  }
}
