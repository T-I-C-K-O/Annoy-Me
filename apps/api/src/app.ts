import cors from "@fastify/cors";
import type { PrismaClient } from "@prisma/client";
import Fastify, { type FastifyInstance } from "fastify";
import { ZodError } from "zod";
import { loadConfig, type Config } from "./config.js";
import { ConnectorRegistry } from "./connectors/registry.js";
import type { Kairo, Logger } from "./context.js";
import { createPrisma } from "./db.js";
import { AppError, errorMessage } from "./lib/errors.js";
import { createParser, type UpdateParser } from "./parser/index.js";
import { registerRoutes } from "./routes.js";
import { startScheduler } from "./scheduler.js";
import { handleUserMessage } from "./services/chat.js";
import { storeMessage } from "./services/messages.js";
import { getSettings } from "./services/settings.js";
import { syncTasks } from "./services/tasks.js";

export interface BuildAppOptions {
  /** Environment to read config from (default: process.env). */
  env?: Record<string, string | undefined>;
  /** Overrides applied after the environment is parsed. */
  config?: Partial<Config>;
  prisma?: PrismaClient;
  /** Clock (tests pin it). */
  now?: () => Date;
  parser?: UpdateParser;
  /** fetch used by the real Jira client (tests). */
  fetchImpl?: typeof fetch;
  /** Fastify logger (default: on, at the configured level, except in tests). */
  logger?: boolean;
  /** Start the cron scheduler and the Google Chat Pub/Sub listener (server.ts: true). */
  startBackground?: boolean;
}

export type KairoApp = FastifyInstance & { kairo: Kairo };

const LOG_REDACT = ["req.headers.authorization", "req.headers.cookie"];

/** Builds the Fastify app. Tests use `(await buildApp()).inject()` without opening a port. */
export async function buildApp(opts: BuildAppOptions = {}): Promise<KairoApp> {
  const config: Config = { ...loadConfig(opts.env ?? process.env), ...opts.config };
  const now = opts.now ?? (() => new Date());
  const ownsPrisma = !opts.prisma;
  const prisma = opts.prisma ?? createPrisma(config.databaseUrl);

  const app = Fastify({
    logger:
      (opts.logger ?? config.logLevel !== "silent") && opts.logger !== false
        ? { level: config.logLevel, redact: LOG_REDACT }
        : false,
  });
  const log: Logger = {
    info: (m) => app.log.info(m),
    warn: (m) => app.log.warn(m),
    error: (m) => app.log.error(m),
  };

  let settingsTz: string;
  try {
    settingsTz = (await getSettings({ prisma, config })).timezone;
  } catch (err) {
    if (ownsPrisma) await prisma.$disconnect();
    throw new Error(
      `Could not open the database (${config.databaseUrl}). Run "npm run db:push --workspace @kairo/api" first. ${errorMessage(err)}`,
    );
  }

  const connectors = new ConnectorRegistry({ config, prisma, now, timezone: settingsTz, log: (m) => log.info(m), fetchImpl: opts.fetchImpl });
  const ctx: Kairo = {
    config,
    prisma,
    connectors,
    parser: opts.parser ?? createParser(config, (m) => log.warn(m)),
    now,
    log,
  };

  // Mock connectors keep their state across restarts by adopting what the database already has.
  const existing = await prisma.task.findMany();
  if (config.mock) {
    connectors.mocks.jira?.hydrate(existing, settingsTz);
    connectors.mocks.gmail?.hydrate(existing);
  }
  const lastSync = await prisma.meta.findUnique({ where: { key: "lastSyncedAt" } });
  if (!lastSync || (config.mock && existing.length === 0)) {
    try {
      await syncTasks(ctx);
    } catch (err) {
      log.warn(`Initial sync failed: ${errorMessage(err)}`);
    }
  }
  if (config.mock && (await prisma.chatMessage.count()) === 0) {
    const settings = await getSettings(ctx);
    await storeMessage(ctx, {
      role: "kairo",
      kind: "message",
      channel: "app",
      text:
        `Hi ${settings.displayName}, I'm Kairo. I collect your tasks from Jira and Gmail and remind you here. ` +
        `Tell me what changed in plain words, like "Login fix is merged, payment API is blocked, move it to Thursday".`,
    });
  }

  await app.register(cors, { origin: [config.webUrl, /^http:\/\/(localhost|127\.0\.0\.1):\d+$/] });

  // POSTs without a body (complete, undo, sync, connect...) may come with or without a JSON content type.
  app.removeContentTypeParser("application/json");
  app.addContentTypeParser("application/json", { parseAs: "string" }, (_req, body, done) => {
    const text = typeof body === "string" ? body : body.toString("utf8");
    if (text.trim() === "") return done(null, undefined);
    try {
      done(null, JSON.parse(text));
    } catch {
      done(new AppError(400, "invalid_json", "Request body is not valid JSON"), undefined);
    }
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof AppError) {
      if (err.statusCode >= 500) req.log.error(err);
      return reply.status(err.statusCode).send(err.toBody());
    }
    if (err instanceof ZodError) {
      return reply.status(400).send({ error: { code: "invalid_request", message: err.issues.map((i) => i.message).join("; ") } });
    }
    const e = err as { statusCode?: number; code?: string; message?: string };
    const status = e.statusCode && e.statusCode >= 400 && e.statusCode < 600 ? e.statusCode : 500;
    if (status >= 500) req.log.error(err);
    const code =
      status === 415 ? "unsupported_media_type" : status === 413 ? "payload_too_large" : status >= 500 ? "internal_error" : "bad_request";
    return reply.status(status).send({ error: { code, message: e.message || "Unexpected error" } });
  });

  app.setNotFoundHandler((req, reply) => {
    reply.status(404).send({ error: { code: "not_found", message: `No route for ${req.method} ${req.url}` } });
  });

  registerRoutes(app, ctx);
  app.decorate("kairo", ctx);

  // Google Chat replies go through the same pipeline as the in-app chat.
  const chatHandler = async (msg: { text: string }) => (await handleUserMessage(ctx, msg.text, "google_chat"))[1].text;
  let scheduler: { stop: () => void } | null = null;
  if (config.mock) {
    await connectors.chat.startListening(chatHandler);
  }
  if (opts.startBackground) {
    if (!config.mock) await connectors.chat.startListening(chatHandler);
    if (config.schedulerEnabled) scheduler = startScheduler(ctx);
  }

  app.addHook("onClose", async () => {
    scheduler?.stop();
    await connectors.chat.stopListening();
    if (ownsPrisma) await prisma.$disconnect();
  });

  for (const note of config.notes) log.info(note);
  return app as unknown as KairoApp;
}
