/**
 * Mock-mode seed: clears the database and loads the realistic mock tasks
 * (PAY-318 overdue, AUTH-142 due today, a vendor email waiting 2 days, ...).
 * Run with `npm run db:seed` (or `npm run db:reset` to recreate the schema first).
 */
import { buildApp } from "../src/app.js";
import { loadConfig, loadDotEnv } from "../src/config.js";
import { createPrisma } from "../src/db.js";

loadDotEnv();
const env = { ...process.env, KAIRO_MOCK: "true", KAIRO_SCHEDULER: "false" };
const prisma = createPrisma(loadConfig(env).databaseUrl);

await prisma.$transaction([
  prisma.appliedAction.deleteMany(),
  prisma.update.deleteMany(),
  prisma.activity.deleteMany(),
  prisma.chatMessage.deleteMany(),
  prisma.reminderLog.deleteMany(),
  prisma.task.deleteMany(),
  prisma.meta.deleteMany(),
  prisma.settings.deleteMany(),
]);

const app = await buildApp({ env, prisma, logger: false });
const tasks = await prisma.task.findMany({ orderBy: { dueAt: "asc" } });
await app.close();
await prisma.$disconnect();

console.log(`Seeded ${tasks.length} mock tasks:`);
for (const t of tasks) console.log(`  ${t.ref.padEnd(34)} ${t.state.padEnd(12)} ${t.title}`);
