import cron from "node-cron";
import type { Kairo } from "./context.js";
import { errorMessage } from "./lib/errors.js";
import { hhmmInTz } from "./lib/time.js";
import { runReminder } from "./services/reminders.js";
import { getSettings } from "./services/settings.js";
import { syncTasks } from "./services/tasks.js";

export const NUDGE_TIME = "15:00";

/**
 * One tick per minute. Reminder times are evaluated in the user's timezone from the current
 * settings, so changing settings takes effect without a restart.
 * - Morning brief at settings.morningBriefTime on weekdays.
 * - Nudge at 15:00 (due-today tasks, plus 2-days-ahead heads-ups).
 * - Real connectors are re-synced every KAIRO_SYNC_INTERVAL_MINUTES.
 * runReminder enforces quiet hours, max per day and once-a-day rules.
 */
export async function schedulerTick(ctx: Kairo, state: { lastSync: number }): Promise<string[]> {
  const done: string[] = [];
  const settings = await getSettings(ctx);
  const now = ctx.now();
  const hhmm = hhmmInTz(now, settings.timezone);

  const interval = ctx.config.syncIntervalMinutes;
  if (!ctx.config.mock && interval > 0 && now.getTime() - state.lastSync >= interval * 60_000) {
    state.lastSync = now.getTime();
    await syncTasks(ctx);
    done.push("sync");
  }
  if (hhmm === settings.morningBriefTime) {
    if (await runReminder(ctx, "morning_brief", { respectRules: true })) done.push("morning_brief");
  }
  if (hhmm === NUDGE_TIME) {
    if (await runReminder(ctx, "nudge", { respectRules: true })) done.push("nudge");
  }
  return done;
}

export function startScheduler(ctx: Kairo): { stop: () => void } {
  const state = { lastSync: ctx.now().getTime() };
  let running = false;
  const task = cron.schedule("* * * * *", async () => {
    if (running) return;
    running = true;
    try {
      const done = await schedulerTick(ctx, state);
      if (done.length > 0) ctx.log.info(`Scheduler: ${done.join(", ")}`);
    } catch (err) {
      ctx.log.error(`Scheduler tick failed: ${errorMessage(err)}`);
    } finally {
      running = false;
    }
  });
  return {
    stop: () => {
      void task.stop();
    },
  };
}
