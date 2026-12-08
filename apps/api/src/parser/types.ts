import type { SourceId, TaskState, UpdatePlan } from "@kairo/shared";

/** What a parser sees about each open task. */
export interface ParserTask {
  id: string;
  source: SourceId;
  ref: string;
  title: string;
  state: TaskState;
  /** YYYY-MM-DD in the user's timezone, or null. */
  due: string | null;
  /** Sender name for email tasks. */
  from: string | null;
}

export interface ParserInput {
  text: string;
  /** YYYY-MM-DD in the user's timezone. */
  today: string;
  timezone: string;
  now: Date;
  displayName: string;
  tasks: ParserTask[];
  /** Tasks the conversation is currently about (from the last reminder or confirmation), most relevant first. */
  focusTaskIds: string[];
}

export interface ParseOutcome {
  plan: UpdatePlan;
  engine: "claude" | "rules";
  /** Why Claude was not used, when it was requested but fell back to rules. */
  fallbackReason?: string;
}

export interface UpdateParser {
  readonly mode: "claude" | "rules";
  parse(input: ParserInput): Promise<ParseOutcome>;
}
