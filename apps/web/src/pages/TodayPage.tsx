import { useSearchParams } from "react-router";
import type { TaskSummary } from "@kairo/shared";
import { errorMessage } from "../api";
import { parseView, viewTitles } from "../components/Layout";
import { QuickUpdate, RecentUpdates } from "../components/QuickUpdate";
import { TaskList } from "../components/TaskList";
import { Card, InlineError, btn, cx } from "../components/ui";
import { dateTime, greeting, longDate } from "../lib/dates";
import { useMe, useSettings, useSyncTasks, useTasks } from "../queries";

const tiles: Array<{ key: keyof TaskSummary; label: string; tone?: "warning" }> = [
  { key: "dueToday", label: "Due today" },
  { key: "overdue", label: "Overdue", tone: "warning" },
  { key: "fromMessages", label: "From mail and chat" },
  { key: "syncedThisWeek", label: "Synced back this week" },
];

function SummaryTiles() {
  // The summary is the same for every view; the "today" query is also what the Today list uses.
  const tasks = useTasks("today");
  const summary = tasks.data?.summary;
  return (
    <section aria-label="Summary" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {tiles.map((tile) => {
        const value = summary?.[tile.key];
        return (
          <div
            key={tile.key}
            data-testid={`summary-tile-${tile.key}`}
            className="rounded-card border border-line bg-surface p-4"
          >
            <p
              className={cx(
                "font-display text-3xl font-semibold",
                tile.tone === "warning" && value ? "text-warning" : "text-ink",
              )}
              data-testid="summary-value"
            >
              {value ?? (tasks.isError ? "-" : <span className="text-muted">...</span>)}
            </p>
            <p className="mt-1 text-sm text-muted">{tile.label}</p>
          </div>
        );
      })}
    </section>
  );
}

function SyncControl({ timeZone }: { timeZone?: string }) {
  const sync = useSyncTasks();
  const tasks = useTasks("today");
  const lastSyncedAt = tasks.data?.lastSyncedAt;
  return (
    <div className="flex flex-col items-start gap-1 sm:items-end">
      <button
        type="button"
        data-testid="sync-now"
        className={btn.secondary}
        disabled={sync.isPending}
        onClick={() => sync.mutate()}
      >
        {sync.isPending ? "Syncing..." : "Sync now"}
      </button>
      <p data-testid="last-synced" className="text-xs text-muted" aria-live="polite">
        {lastSyncedAt ? `Last synced ${dateTime(lastSyncedAt, undefined, timeZone)}` : "Not synced yet"}
      </p>
      {sync.isError ? <InlineError testId="sync-error">Sync failed: {errorMessage(sync.error)}</InlineError> : null}
    </div>
  );
}

export function TodayPage() {
  const [params] = useSearchParams();
  const view = parseView(params.get("view"));
  const me = useMe();
  const settings = useSettings();
  const timeZone = settings.data?.timezone;
  const name = (me.data?.displayName ?? settings.data?.displayName ?? "").split(" ")[0];
  const now = new Date();

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 data-testid="greeting" className="font-display text-2xl font-semibold tracking-tight sm:text-3xl">
            {greeting(now, timeZone)}
            {name ? `, ${name}` : ""}
          </h1>
          <p data-testid="today-date" className="mt-1 text-muted">
            {longDate(now, timeZone)}
          </p>
        </div>
        <SyncControl timeZone={timeZone} />
      </header>

      <SummaryTiles />

      {/* grid-cols-1 (minmax(0,1fr)): without it the implicit column grows to fit nowrap text and the page scrolls sideways on phones. */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
        <Card aria-labelledby="task-list-heading">
          <h2 id="task-list-heading" data-testid="task-view-title" className="mb-2 font-display text-lg font-semibold">
            {viewTitles[view]}
          </h2>
          <TaskList view={view} timeZone={timeZone} />
        </Card>

        <div className="space-y-6">
          <Card>
            <QuickUpdate timeZone={timeZone} />
          </Card>
          <Card>
            <RecentUpdates timeZone={timeZone} />
          </Card>
        </div>
      </div>
    </div>
  );
}
