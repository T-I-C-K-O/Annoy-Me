import { existsSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

/** apps/api directory (config paths are resolved relative to it). */
export const API_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** Model used by the Claude update parser. */
export const CLAUDE_MODEL = "claude-opus-5-5";

const emptyToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);
const optionalString = z.preprocess(emptyToUndefined, z.string().optional());
const boolFlag = z.preprocess(
  emptyToUndefined,
  z
    .enum(["true", "false", "1", "0", "yes", "no"])
    .transform((v) => v === "true" || v === "1" || v === "yes")
    .optional(),
);

/** Every environment variable the API reads. Documented in apps/api/.env.example. */
export const EnvSchema = z.object({
  NODE_ENV: optionalString,
  PORT: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(65535).default(4000)),
  HOST: z.preprocess(emptyToUndefined, z.string().default("localhost")),
  WEB_URL: z.preprocess(emptyToUndefined, z.string().url().default("http://localhost:5173")),
  LOG_LEVEL: z.preprocess(
    emptyToUndefined,
    z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  ),
  DATABASE_URL: z.preprocess(emptyToUndefined, z.string().default("file:./dev.db")),

  KAIRO_MOCK: boolFlag,
  KAIRO_AI: z.preprocess(emptyToUndefined, z.enum(["claude", "rules"]).default("rules")),
  KAIRO_SCHEDULER: boolFlag,
  KAIRO_SYNC_INTERVAL_MINUTES: z.preprocess(emptyToUndefined, z.coerce.number().int().min(0).default(10)),
  KAIRO_DISPLAY_NAME: z.preprocess(emptyToUndefined, z.string().default("Alex")),
  KAIRO_TIMEZONE: optionalString,

  ANTHROPIC_API_KEY: optionalString,

  JIRA_BASE_URL: z.preprocess(emptyToUndefined, z.string().url().optional()),
  JIRA_EMAIL: optionalString,
  JIRA_API_TOKEN: optionalString,
  JIRA_JQL: z.preprocess(
    emptyToUndefined,
    z.string().default("assignee = currentUser() AND statusCategory != Done ORDER BY duedate ASC"),
  ),
  JIRA_BLOCKED_LABEL: z.preprocess(emptyToUndefined, z.string().default("blocked")),

  GOOGLE_CLIENT_ID: optionalString,
  GOOGLE_CLIENT_SECRET: optionalString,
  GOOGLE_REDIRECT_URI: z.preprocess(
    emptyToUndefined,
    z.string().url().default("http://localhost:4000/api/auth/google/callback"),
  ),
  GMAIL_DONE_LABEL: z.preprocess(emptyToUndefined, z.string().default("Kairo/Done")),
  GMAIL_MAX_THREADS: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(100).default(25)),

  GOOGLE_CHAT_SERVICE_ACCOUNT_FILE: optionalString,
  GOOGLE_CHAT_SPACE: optionalString,
  GOOGLE_CHAT_USER: optionalString,
  GOOGLE_CLOUD_PROJECT: optionalString,
  GOOGLE_PUBSUB_SUBSCRIPTION: optionalString,
});
export type Env = z.infer<typeof EnvSchema>;

export interface Config {
  port: number;
  host: string;
  webUrl: string;
  logLevel: Env["LOG_LEVEL"];
  databaseUrl: string;
  /** True when every connector is an in-memory fake. */
  mock: boolean;
  aiMode: "claude" | "rules";
  schedulerEnabled: boolean;
  syncIntervalMinutes: number;
  defaultDisplayName: string;
  defaultTimezone: string;
  jira: { baseUrl: string; email: string; apiToken: string; jql: string; blockedLabel: string } | null;
  jiraBlockedLabel: string;
  google: { clientId: string; clientSecret: string; redirectUri: string } | null;
  gmail: { doneLabel: string; maxThreads: number };
  chat: {
    serviceAccountFile: string;
    space: string | null;
    user: string | null;
    projectId: string | null;
    subscription: string | null;
  } | null;
  /** Human-readable notes about how the config was resolved (logged at start-up). */
  notes: string[];
}

function systemTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

/** Loads apps/api/.env into process.env if it exists (never overrides already-set vars). */
export function loadDotEnv(file = join(API_DIR, ".env")): boolean {
  if (!existsSync(file)) return false;
  process.loadEnvFile(file);
  return true;
}

/**
 * Validates the environment and resolves the run mode.
 * KAIRO_MOCK unset: mock when no source has credentials, real otherwise.
 * KAIRO_MOCK=true: every connector is a fake. KAIRO_MOCK=false: real, unconfigured ones are "not connected".
 */
export function loadConfig(source: Record<string, string | undefined> = process.env): Config {
  const parsed = EnvSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid configuration in apps/api/.env: ${issues}`);
  }
  const env = parsed.data;
  const notes: string[] = [];

  const jira =
    env.JIRA_BASE_URL && env.JIRA_EMAIL && env.JIRA_API_TOKEN
      ? {
          baseUrl: env.JIRA_BASE_URL.replace(/\/+$/, ""),
          email: env.JIRA_EMAIL,
          apiToken: env.JIRA_API_TOKEN,
          jql: env.JIRA_JQL,
          blockedLabel: env.JIRA_BLOCKED_LABEL,
        }
      : null;
  const google =
    env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
      ? { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET, redirectUri: env.GOOGLE_REDIRECT_URI }
      : null;
  const saFile = env.GOOGLE_CHAT_SERVICE_ACCOUNT_FILE
    ? isAbsolute(env.GOOGLE_CHAT_SERVICE_ACCOUNT_FILE)
      ? env.GOOGLE_CHAT_SERVICE_ACCOUNT_FILE
      : resolve(API_DIR, env.GOOGLE_CHAT_SERVICE_ACCOUNT_FILE)
    : null;
  const chat = saFile
    ? {
        serviceAccountFile: saFile,
        space: env.GOOGLE_CHAT_SPACE ?? null,
        user: env.GOOGLE_CHAT_USER
          ? env.GOOGLE_CHAT_USER.startsWith("users/")
            ? env.GOOGLE_CHAT_USER
            : `users/${env.GOOGLE_CHAT_USER}`
          : null,
        projectId: env.GOOGLE_CLOUD_PROJECT ?? null,
        subscription: env.GOOGLE_PUBSUB_SUBSCRIPTION ?? null,
      }
    : null;

  const anyCredentials = Boolean(jira || google || chat);
  let mock: boolean;
  if (env.KAIRO_MOCK === undefined) {
    mock = !anyCredentials;
    notes.push(
      mock
        ? "KAIRO_MOCK not set and no credentials found: running in mock mode."
        : "KAIRO_MOCK not set and credentials found: running with real connectors.",
    );
  } else {
    mock = env.KAIRO_MOCK;
  }

  if (chat && !existsSync(chat.serviceAccountFile)) {
    notes.push(`GOOGLE_CHAT_SERVICE_ACCOUNT_FILE does not exist: ${chat.serviceAccountFile}`);
  }

  let aiMode = env.KAIRO_AI;
  if (aiMode === "claude" && !env.ANTHROPIC_API_KEY) {
    notes.push(
      "KAIRO_AI=claude without ANTHROPIC_API_KEY: relying on an `ant auth login` profile; falls back to rules on auth errors.",
    );
  }

  const testing = env.NODE_ENV === "test" || Boolean(source.VITEST);
  return {
    port: env.PORT,
    host: env.HOST,
    webUrl: env.WEB_URL.replace(/\/+$/, ""),
    logLevel: env.LOG_LEVEL,
    databaseUrl: env.DATABASE_URL,
    mock,
    aiMode,
    schedulerEnabled: env.KAIRO_SCHEDULER ?? !testing,
    syncIntervalMinutes: env.KAIRO_SYNC_INTERVAL_MINUTES,
    defaultDisplayName: env.KAIRO_DISPLAY_NAME,
    defaultTimezone: env.KAIRO_TIMEZONE ?? systemTimezone(),
    jira,
    jiraBlockedLabel: env.JIRA_BLOCKED_LABEL,
    google,
    gmail: { doneLabel: env.GMAIL_DONE_LABEL, maxThreads: env.GMAIL_MAX_THREADS },
    chat,
    notes,
  };
}
