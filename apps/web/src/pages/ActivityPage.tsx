import { EmptyState, ErrorState, LoadingState, PageHeader, SourceBadge, Card } from "../components/ui";
import { dateTime } from "../lib/dates";
import { useActivity, useSettings } from "../queries";

export function ActivityPage() {
  const activity = useActivity();
  const settings = useSettings();
  const timeZone = settings.data?.timezone;
  const entries = activity.data ? [...activity.data].sort((a, b) => b.at.localeCompare(a.at)) : [];

  return (
    <div>
      <PageHeader title="Activity" subtitle="Everything I changed for you, newest first." />
      <Card>
        {activity.isPending ? (
          <LoadingState label="Loading activity..." testId="activity-loading" />
        ) : activity.isError ? (
          <ErrorState
            title="I couldn't load your activity."
            error={activity.error}
            onRetry={() => void activity.refetch()}
            testId="activity-error"
          />
        ) : entries.length === 0 ? (
          <EmptyState title="Nothing yet." testId="activity-empty">
            When I update Jira, draft an email or post in Chat for you, it shows up here.
          </EmptyState>
        ) : (
          <ol data-testid="activity-list" className="divide-y divide-line">
            {entries.map((entry) => (
              <li
                key={entry.id}
                data-testid="activity-item"
                data-source={entry.source}
                data-update-id={entry.updateId ?? undefined}
                className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:gap-4"
              >
                <time dateTime={entry.at} className="w-36 shrink-0 text-sm text-muted">
                  {dateTime(entry.at, undefined, timeZone)}
                </time>
                <span className="shrink-0">
                  <SourceBadge source={entry.source} />
                </span>
                <span data-testid="activity-text" className="min-w-0 flex-1">
                  {entry.text}
                </span>
              </li>
            ))}
          </ol>
        )}
      </Card>
    </div>
  );
}
