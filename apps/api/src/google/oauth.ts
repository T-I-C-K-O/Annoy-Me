import { randomBytes } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { google, type Auth } from "googleapis";

/** Gmail scope: read threads, create drafts, add labels. Never used to send. */
export const GMAIL_SCOPES = ["https://www.googleapis.com/auth/gmail.modify"];

export interface GoogleOAuthConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

/**
 * OAuth 2 consent flow for Gmail, with tokens stored in SQLite (prototype only:
 * encrypt them before any shared deployment).
 */
export class GoogleOAuth {
  private readonly states = new Map<string, number>(); // state -> expiry (ms)
  private client: Auth.OAuth2Client | null = null;

  constructor(
    private readonly cfg: GoogleOAuthConfig,
    private readonly prisma: PrismaClient,
  ) {}

  private newClient(): Auth.OAuth2Client {
    return new google.auth.OAuth2(this.cfg.clientId, this.cfg.clientSecret, this.cfg.redirectUri);
  }

  authUrl(): string {
    const state = randomBytes(16).toString("hex");
    this.states.set(state, Date.now() + 10 * 60_000);
    return this.newClient().generateAuthUrl({
      access_type: "offline",
      prompt: "consent",
      include_granted_scopes: true,
      scope: GMAIL_SCOPES,
      state,
    });
  }

  /** Validates the state, exchanges the code and stores the tokens. Returns the account email. */
  async handleCallback(code: string, state: string | undefined): Promise<string | null> {
    const expiry = state ? this.states.get(state) : undefined;
    if (!state || !expiry || expiry < Date.now()) {
      throw new Error("The sign-in link expired or did not come from Kairo. Start again from the Connect page.");
    }
    this.states.delete(state);
    const client = this.newClient();
    const { tokens } = await client.getToken(code);
    client.setCredentials(tokens);
    let email: string | null = null;
    try {
      const profile = await google.gmail({ version: "v1", auth: client }).users.getProfile({ userId: "me" });
      email = profile.data.emailAddress ?? null;
    } catch {
      /* keep tokens even if the profile call fails */
    }
    await this.prisma.oAuthToken.upsert({
      where: { provider: "google" },
      create: {
        provider: "google",
        accessToken: tokens.access_token ?? null,
        refreshToken: tokens.refresh_token ?? null,
        expiryDate: tokens.expiry_date ? new Date(tokens.expiry_date) : null,
        scope: tokens.scope ?? null,
        email,
      },
      update: {
        accessToken: tokens.access_token ?? null,
        ...(tokens.refresh_token ? { refreshToken: tokens.refresh_token } : {}),
        expiryDate: tokens.expiry_date ? new Date(tokens.expiry_date) : null,
        scope: tokens.scope ?? null,
        email,
      },
    });
    this.client = null;
    return email;
  }

  async storedEmail(): Promise<string | null> {
    const row = await this.prisma.oAuthToken.findUnique({ where: { provider: "google" } });
    return row?.email ?? null;
  }

  async hasTokens(): Promise<boolean> {
    const row = await this.prisma.oAuthToken.findUnique({ where: { provider: "google" } });
    return Boolean(row && (row.refreshToken || row.accessToken));
  }

  /** An authorized client, or null when the user has not connected Gmail. Refreshed tokens are persisted. */
  async authorizedClient(): Promise<Auth.OAuth2Client | null> {
    if (this.client) return this.client;
    const row = await this.prisma.oAuthToken.findUnique({ where: { provider: "google" } });
    if (!row || !(row.refreshToken || row.accessToken)) return null;
    const client = this.newClient();
    client.setCredentials({
      access_token: row.accessToken ?? undefined,
      refresh_token: row.refreshToken ?? undefined,
      expiry_date: row.expiryDate?.getTime(),
      scope: row.scope ?? undefined,
    });
    client.on("tokens", (tokens) => {
      void this.prisma.oAuthToken
        .update({
          where: { provider: "google" },
          data: {
            accessToken: tokens.access_token ?? undefined,
            ...(tokens.refresh_token ? { refreshToken: tokens.refresh_token } : {}),
            expiryDate: tokens.expiry_date ? new Date(tokens.expiry_date) : undefined,
          },
        })
        .catch(() => undefined);
    });
    this.client = client;
    return client;
  }

  async revoke(): Promise<void> {
    const row = await this.prisma.oAuthToken.findUnique({ where: { provider: "google" } });
    if (row?.accessToken) {
      try {
        await this.newClient().revokeToken(row.accessToken);
      } catch {
        /* token may already be invalid */
      }
    }
    await this.prisma.oAuthToken.deleteMany({ where: { provider: "google" } });
    this.client = null;
  }
}
