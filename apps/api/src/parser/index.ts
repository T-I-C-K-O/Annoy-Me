import type { Config } from "../config.js";
import { ClaudeParser } from "./claude.js";
import { RulesParser } from "./rules.js";
import type { UpdateParser } from "./types.js";

export type { ParserInput, ParserTask, ParseOutcome, UpdateParser } from "./types.js";

export function createParser(config: Config, log: (msg: string) => void): UpdateParser {
  return config.aiMode === "claude" ? new ClaudeParser({ log }) : new RulesParser();
}
