// Runs the Prisma CLI with apps/api/.env loaded (if present) and a default
// DATABASE_URL, so `db push` / `generate` work with no .env at all.
// Usage: node scripts/prisma.mjs <prisma args...>
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const here = dirname(fileURLToPath(import.meta.url));
const apiDir = join(here, "..");
const envFile = join(apiDir, ".env");

if (existsSync(envFile) && typeof process.loadEnvFile === "function") {
  try {
    process.loadEnvFile(envFile);
  } catch (err) {
    console.warn(`[kairo] could not read ${envFile}: ${err.message}`);
  }
}
if (!process.env.DATABASE_URL) process.env.DATABASE_URL = "file:./dev.db";

const require = createRequire(import.meta.url);
let cli;
try {
  cli = require.resolve("prisma/build/index.js", { paths: [apiDir] });
} catch {
  console.warn("[kairo] prisma CLI not installed yet; skipping `prisma " + process.argv.slice(2).join(" ") + "`");
  process.exit(0);
}

const result = spawnSync(process.execPath, [cli, ...process.argv.slice(2)], {
  cwd: apiDir,
  stdio: "inherit",
  env: process.env,
});
process.exit(result.status ?? 1);
