import { isAbsolute, resolve } from "node:path";
import { PrismaClient } from "@prisma/client";
import { API_DIR } from "./config.js";

/**
 * SQLite URLs like "file:./dev.db" are relative to prisma/schema.prisma for the Prisma CLI.
 * Resolve them the same way here so the app and `npm run db:push` use the same file.
 */
export function resolveDatabaseUrl(url: string): string {
  if (!url.startsWith("file:")) return url;
  const path = url.slice("file:".length);
  if (isAbsolute(path) || /^[A-Za-z]:[\\/]/.test(path)) return url;
  return `file:${resolve(API_DIR, "prisma", path).replace(/\\/g, "/")}`;
}

export function createPrisma(databaseUrl: string): PrismaClient {
  return new PrismaClient({ datasourceUrl: resolveDatabaseUrl(databaseUrl) });
}
