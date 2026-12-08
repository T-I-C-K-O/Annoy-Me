import type { PrismaClient } from "@prisma/client";
import type { Config } from "./config.js";
import type { ConnectorRegistry } from "./connectors/registry.js";
import type { UpdateParser } from "./parser/index.js";

export interface Logger {
  info(msg: string): void;
  warn(msg: string): void;
  error(msg: string): void;
}

/** Everything a service needs; one instance per app. */
export interface Kairo {
  config: Config;
  prisma: PrismaClient;
  connectors: ConnectorRegistry;
  parser: UpdateParser;
  now: () => Date;
  log: Logger;
}
