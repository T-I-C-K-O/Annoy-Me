import { useId, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router";
import { Settings, type Integration, type SourceId } from "@kairo/shared";
import { errorMessage } from "../api";
import {
  Card,
  EmptyState,
  ErrorState,
  InlineError,
  IntegrationStatusPill,
  LoadingState,
  PageHeader,
  SourceDot,
  btn,
  inputClass,
  sourceNames,
} from "../components/ui";
import { useConnectIntegration, useDisconnectIntegration, useIntegrations, useSettings, useSaveSettings } from "../queries";

function IntegrationCard({ integration }: { integration: Integration }) {
  const connect = useConnectIntegration();
  const disconnect = useDisconnectIntegration();
  const isLinked = integration.status === "connected" || integration.status === "mock";
  const busy = connect.isPending || disconnect.isPending;
  const error = connect.error ?? disconnect.error;
  const headingId = `integration-${integration.id}-name`;

  return (
    <article
      data-testid={`integration-card-${integration.id}`}
      data-status={integration.status}
      aria-labelledby={headingId}
      className="flex flex-col rounded-card border border-line bg-surface p-5"
    >
      <div className="flex items-start justify-between gap-3">
        <h2 id={headingId} className="flex items-center gap-2 font-display text-lg font-semibold">
          <SourceDot source={integration.id} />
          {integration.name}
        </h2>
        <IntegrationStatusPill status={integration.status} testId="integration-status" />
      </div>
      {integration.detail ? (
        <p data-testid="integration-detail" className={`mt-1 text-sm ${integration.status === "error" ? "text-danger" : "text-muted"}`}>
          {integration.detail}
        </p>
      ) : null}
      <dl className="mt-4 flex-1 space-y-3 text-sm">
        <div>
          <dt className="font-semibold">What I read</dt>
          <dd className="text-muted">{integration.reads}</dd>
        </div>
        <div>
          <dt className="font-semibold">What I write back</dt>
          <dd className="text-muted">{integration.writes}</dd>
        </div>
      </dl>
      <div className="mt-5">
        {isLinked ? (
          <button
            type="button"
            data-testid="integration-disconnect"
            className={btn.secondary}
            disabled={busy}
            onClick={() => disconnect.mutate(integration.id)}
          >
            {disconnect.isPending ? "Disconnecting..." : `Disconnect ${integration.name}`}
          </button>
        ) : (
          <button
            type="button"
            data-testid="integration-connect"
            className={btn.primary}
            disabled={busy}
            onClick={() => connect.mutate(integration.id)}
          >
            {connect.isPending ? "Connecting..." : `Connect ${integration.name}`}
          </button>
        )}
        {error ? (
          <div className="mt-2">
            <InlineError testId="integration-error">{errorMessage(error)}</InlineError>
          </div>
        ) : null}
      </div>
    </article>
  );
}

const quietHoursOptions: Array<{ value: Settings["quietHours"]; label: string }> = [
  { value: "after_18_and_weekends", label: "After 18:00 and at weekends" },
  { value: "after_20", label: "After 20:00" },
  { value: "never", label: "No quiet hours" },
];

function SettingsForm({ initial }: { initial: Settings }) {
  const ids = {
    channel: useId(),
    brief: useId(),
    quiet: useId(),
    max: useId(),
    ask: useId(),
    maxHint: useId(),
  };
  const [draft, setDraft] = useState<Settings>(initial);
  const [maxText, setMaxText] = useState(String(initial.maxRemindersPerDay));
  const [invalid, setInvalid] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const save = useSaveSettings();

  const update = <K extends keyof Settings>(key: K, value: Settings[K]) => {
    setSaved(false);
    setDraft((d) => ({ ...d, [key]: value }));
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const candidate = { ...draft, maxRemindersPerDay: Number(maxText) };
    const parsed = Settings.safeParse(candidate);
    if (!parsed.success) {
      const field = parsed.error.issues[0]?.path[0];
      setInvalid(
        field === "maxRemindersPerDay"
          ? "Reminders per day must be a whole number from 1 to 10."
          : field === "morningBriefTime"
            ? "Pick a morning brief time, like 09:00."
            : "Some settings aren't valid. Check the form and try again.",
      );
      return;
    }
    setInvalid(null);
    save.mutate(parsed.data, {
      onSuccess: (s) => {
        setDraft(s);
        setMaxText(String(s.maxRemindersPerDay));
        setSaved(true);
      },
    });
  };

  const fieldLabel = "block text-sm font-semibold";

  return (
    <form data-testid="settings-form" onSubmit={onSubmit} noValidate className="grid gap-5 sm:grid-cols-2">
      <div>
        <label htmlFor={ids.channel} className={fieldLabel}>
          Remind me in
        </label>
        <select
          id={ids.channel}
          data-testid="settings-channel"
          className={`${inputClass} mt-1.5 min-h-11`}
          value={draft.reminderChannel}
          onChange={(e) => update("reminderChannel", e.target.value as Settings["reminderChannel"])}
        >
          <option value="google_chat">Google Chat</option>
          <option value="app">The Kairo app</option>
        </select>
      </div>

      <div>
        <label htmlFor={ids.brief} className={fieldLabel}>
          Morning brief at
        </label>
        <input
          id={ids.brief}
          data-testid="settings-brief-time"
          type="time"
          required
          className={`${inputClass} mt-1.5 min-h-11`}
          value={draft.morningBriefTime}
          onChange={(e) => update("morningBriefTime", e.target.value)}
        />
      </div>

      <div>
        <label htmlFor={ids.quiet} className={fieldLabel}>
          Quiet hours
        </label>
        <select
          id={ids.quiet}
          data-testid="settings-quiet-hours"
          className={`${inputClass} mt-1.5 min-h-11`}
          value={draft.quietHours}
          onChange={(e) => update("quietHours", e.target.value as Settings["quietHours"])}
        >
          {quietHoursOptions.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor={ids.max} className={fieldLabel}>
          Most reminders per day
        </label>
        <input
          id={ids.max}
          data-testid="settings-max-per-day"
          type="number"
          inputMode="numeric"
          min={1}
          max={10}
          step={1}
          aria-describedby={ids.maxHint}
          className={`${inputClass} mt-1.5 min-h-11`}
          value={maxText}
          onChange={(e) => {
            setSaved(false);
            setMaxText(e.target.value);
          }}
        />
        <p id={ids.maxHint} className="mt-1 text-xs text-muted">
          From 1 to 10. Reminders are always grouped into one message.
        </p>
      </div>

      <div className="flex items-start gap-3 sm:col-span-2">
        <input
          id={ids.ask}
          data-testid="settings-ask-before"
          type="checkbox"
          className="mt-0.5 size-5 accent-accent"
          checked={draft.askBeforePostingInSharedSpaces}
          onChange={(e) => update("askBeforePostingInSharedSpaces", e.target.checked)}
        />
        <label htmlFor={ids.ask} className="text-sm">
          <span className="font-semibold">Ask me before posting in shared spaces</span>
          <span className="block text-muted">I'll check with you before posting anything other people can see.</span>
        </label>
      </div>

      <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
        <button type="submit" data-testid="settings-save" className={btn.primary} disabled={save.isPending}>
          {save.isPending ? "Saving..." : "Save settings"}
        </button>
        <span aria-live="polite">
          {saved ? (
            <span data-testid="settings-saved" className="text-sm font-medium text-success-ink">
              Saved.
            </span>
          ) : null}
        </span>
        {invalid ? <InlineError testId="settings-invalid">{invalid}</InlineError> : null}
        {save.isError ? <InlineError testId="settings-error">I couldn't save: {errorMessage(save.error)}</InlineError> : null}
      </div>
    </form>
  );
}

/** After the Google OAuth callback the API redirects here; `?connected=<id>` or `?error=<message>` are shown if present. */
function OAuthReturnNotice() {
  const [params] = useSearchParams();
  const connected = params.get("connected");
  const error = params.get("error");
  if (error) return <InlineError testId="oauth-error">Connecting didn't finish: {error}</InlineError>;
  if (connected) {
    const name = sourceNames[connected as SourceId] ?? connected;
    return (
      <p role="status" data-testid="oauth-connected" className="text-sm font-medium text-success-ink">
        {name} is connected.
      </p>
    );
  }
  return null;
}

export function ConnectPage() {
  const integrations = useIntegrations();
  const settings = useSettings();

  return (
    <div className="space-y-8">
      <PageHeader
        title="Connect your tools"
        subtitle="I read your tasks from these tools and write your updates back. Gmail replies are always saved as drafts, never sent."
      />
      <OAuthReturnNotice />

      <section aria-label="Integrations">
        {integrations.isPending ? (
          <LoadingState label="Loading your tools..." testId="integrations-loading" />
        ) : integrations.isError ? (
          <ErrorState
            title="I couldn't load your tools."
            error={integrations.error}
            onRetry={() => void integrations.refetch()}
            testId="integrations-error"
          />
        ) : integrations.data.length === 0 ? (
          <EmptyState title="No tools available." testId="integrations-empty" />
        ) : (
          <div data-testid="integration-list" className="grid gap-4 md:grid-cols-3">
            {integrations.data.map((i) => (
              <IntegrationCard key={i.id} integration={i} />
            ))}
          </div>
        )}
      </section>

      <Card aria-labelledby="settings-heading">
        <h2 id="settings-heading" className="font-display text-lg font-semibold">
          Reminders
        </h2>
        <p className="mb-5 mt-1 text-sm text-muted">Helpful, never annoying. Every change I make can be undone.</p>
        {settings.isPending ? (
          <LoadingState label="Loading settings..." testId="settings-loading" />
        ) : settings.isError ? (
          <ErrorState
            title="I couldn't load your settings."
            error={settings.error}
            onRetry={() => void settings.refetch()}
            testId="settings-load-error"
          />
        ) : (
          <SettingsForm initial={settings.data} />
        )}
      </Card>
    </div>
  );
}
