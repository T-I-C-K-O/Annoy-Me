import type { Integration, SourceId } from "@kairo/shared";
import type { PrismaClient } from "@prisma/client";
import type { Config } from "../config.js";
import { GoogleOAuth } from "../google/oauth.js";
import { GmailConnector } from "./gmail.js";
import { GoogleChatApi, GoogleChatConnector, MockChatApi, PubSubChatInbox } from "./googleChat.js";
import { HttpJiraApi, JiraConnector } from "./jira.js";
import { MockGmailApi } from "./mockGmail.js";
import { MockJiraApi } from "./mockJira.js";
import type { Connector, MockWrite } from "./types.js";

const DISABLED_KEY = (id: SourceId) => `integration.disabled.${id}`;
const CHAT_SPACE_KEY = "google_chat.space";

export interface RegistryDeps {
  config: Config;
  prisma: PrismaClient;
  now: () => Date;
  timezone: string;
  log: (msg: string) => void;
  /** Override the Jira fetch (tests). */
  fetchImpl?: typeof fetch;
}

/** Builds the real or mock connector for each source and tracks enable/disable + last errors. */
export class ConnectorRegistry {
  readonly jira: JiraConnector;
  readonly gmail: GmailConnector;
  readonly chat: GoogleChatConnector;
  readonly oauth: GoogleOAuth | null;
  readonly mocks: { jira: MockJiraApi | null; gmail: MockGmailApi | null; chat: MockChatApi | null };
  private readonly lastErrors = new Map<SourceId, string>();

  constructor(private readonly deps: RegistryDeps) {
    const { config, prisma, now, timezone } = deps;
    const mock = config.mock;

    const mockJira = mock ? new MockJiraApi(now, timezone) : null;
    const mockGmail = mock ? new MockGmailApi(now, timezone) : null;
    const mockChat = mock ? new MockChatApi(now) : null;
    this.mocks = { jira: mockJira, gmail: mockGmail, chat: mockChat };

    this.jira = new JiraConnector(
      mockJira ?? (config.jira ? new HttpJiraApi(config.jira.baseUrl, config.jira.email, config.jira.apiToken, deps.fetchImpl) : null),
      mock ? "mock" : config.jira ? "real" : "off",
      { jql: config.jira?.jql ?? "", blockedLabel: config.jiraBlockedLabel, now },
    );

    this.oauth = !mock && config.google ? new GoogleOAuth(config.google, prisma) : null;
    this.gmail = new GmailConnector(
      mockGmail ? { api: mockGmail } : this.oauth ? { oauth: this.oauth } : null,
      mock ? "mock" : this.oauth ? "real" : "off",
      { doneLabel: config.gmail.doneLabel, maxThreads: config.gmail.maxThreads, now },
    );

    const chatCfg = config.chat;
    const spaceStore = {
      get: async () => (await prisma.meta.findUnique({ where: { key: CHAT_SPACE_KEY } }))?.value ?? null,
      set: async (space: string) => {
        await prisma.meta.upsert({ where: { key: CHAT_SPACE_KEY }, create: { key: CHAT_SPACE_KEY, value: space }, update: { value: space } });
      },
    };
    this.chat = new GoogleChatConnector(
      mockChat ?? (chatCfg ? new GoogleChatApi(chatCfg.serviceAccountFile) : null),
      !mock && chatCfg?.subscription
        ? new PubSubChatInbox({ projectId: chatCfg.projectId, keyFilename: chatCfg.serviceAccountFile, subscription: chatCfg.subscription })
        : null,
      mock ? "mock" : chatCfg ? "real" : "off",
      {
        configuredSpace: chatCfg?.space ?? null,
        user: chatCfg?.user ?? null,
        spaceStore,
        serviceAccountFile: chatCfg?.serviceAccountFile ?? null,
        now,
        log: deps.log,
      },
    );
  }

  all(): Connector[] {
    return [this.jira, this.gmail, this.chat];
  }

  /** Sources that produce tasks in phase 1. */
  taskSources(): Connector[] {
    return [this.jira, this.gmail];
  }

  get(id: SourceId): Connector {
    if (id === "jira") return this.jira;
    if (id === "gmail") return this.gmail;
    return this.chat;
  }

  async isEnabled(id: SourceId): Promise<boolean> {
    const row = await this.deps.prisma.meta.findUnique({ where: { key: DISABLED_KEY(id) } });
    return row?.value !== "true";
  }

  async setEnabled(id: SourceId, enabled: boolean) {
    await this.deps.prisma.meta.upsert({
      where: { key: DISABLED_KEY(id) },
      create: { key: DISABLED_KEY(id), value: enabled ? "false" : "true" },
      update: { value: enabled ? "false" : "true" },
    });
  }

  setLastError(id: SourceId, message: string | null) {
    if (message) this.lastErrors.set(id, message);
    else this.lastErrors.delete(id);
  }

  async integration(id: SourceId): Promise<Integration> {
    const c = this.get(id);
    const base = { id, name: c.name, reads: c.reads, writes: c.writes };
    if (!(await this.isEnabled(id))) {
      return { ...base, status: "not_connected", detail: "Disconnected. Click Connect to turn it back on." };
    }
    const s = await c.status();
    const lastError = this.lastErrors.get(id);
    if (lastError && s.status === "connected") return { ...base, status: "error", detail: lastError };
    return { ...base, status: s.status, detail: s.detail };
  }

  async integrations(): Promise<Integration[]> {
    return Promise.all((["jira", "gmail", "google_chat"] as const).map((id) => this.integration(id)));
  }

  /** Every write a mock connector recorded, oldest first. Empty with real connectors. */
  mockWrites(): MockWrite[] {
    return [...(this.mocks.jira?.writes ?? []), ...(this.mocks.gmail?.writes ?? []), ...(this.mocks.chat?.writes ?? [])].sort(
      (a, b) => a.at.localeCompare(b.at),
    );
  }
}
