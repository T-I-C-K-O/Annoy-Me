import type { ReactNode } from "react";
import type { IntegrationStatus, SourceId } from "@kairo/shared";
import { errorMessage } from "../api";

// ---------- Class helpers ----------

export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

const btnBase =
  "inline-flex items-center justify-center gap-2 rounded-control font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60";

export const btn = {
  primary: cx(btnBase, "min-h-11 px-4 bg-accent text-white hover:bg-accent-hover"),
  secondary: cx(btnBase, "min-h-11 px-4 border border-line bg-surface text-ink hover:bg-ground"),
  small: cx(btnBase, "min-h-9 px-3 text-sm border border-line bg-surface text-ink hover:bg-ground"),
  link: "font-medium text-accent underline-offset-2 hover:underline",
};

export const inputClass =
  "w-full rounded-control border border-line bg-surface px-3 py-2 text-ink placeholder:text-muted focus-visible:border-accent";

// ---------- Layout ----------

export function Card({
  children,
  className,
  as: Tag = "section",
  ...rest
}: {
  children: ReactNode;
  className?: string;
  as?: "section" | "div" | "article" | "form";
} & Record<`data-${string}` | `aria-${string}`, string | undefined>) {
  return (
    <Tag className={cx("rounded-card border border-line bg-surface p-4 sm:p-6", className)} {...rest}>
      {children}
    </Tag>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="font-display text-2xl font-semibold tracking-tight sm:text-3xl">{title}</h1>
        {subtitle ? <p className="mt-1 text-muted">{subtitle}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </header>
  );
}

// ---------- Sources ----------

export const sourceNames: Record<SourceId | "kairo", string> = {
  jira: "Jira",
  gmail: "Gmail",
  google_chat: "Google Chat",
  kairo: "Kairo",
};

const sourceDot: Record<SourceId | "kairo", string> = {
  jira: "bg-jira",
  gmail: "bg-gmail",
  google_chat: "bg-gchat",
  kairo: "bg-accent",
};

export function SourceDot({ source }: { source: SourceId | "kairo" }) {
  return <span aria-hidden="true" className={cx("inline-block size-2 shrink-0 rounded-full", sourceDot[source])} />;
}

export function SourceBadge({ source, testId }: { source: SourceId | "kairo"; testId?: string }) {
  return (
    <span
      data-testid={testId}
      className="inline-flex items-center gap-1.5 rounded-full bg-pill px-2.5 py-0.5 text-xs font-medium text-pill-ink"
    >
      <SourceDot source={source} />
      {sourceNames[source]}
    </span>
  );
}

// ---------- Status pills ----------

export const integrationStatusLabel: Record<IntegrationStatus, string> = {
  connected: "Connected",
  not_connected: "Not connected",
  error: "Needs attention",
  mock: "Mock data",
};

export function IntegrationStatusPill({ status, testId }: { status: IntegrationStatus; testId?: string }) {
  const style: Record<IntegrationStatus, string> = {
    connected: "bg-success-soft text-success-ink",
    mock: "bg-accent-soft text-accent-ink",
    not_connected: "bg-pill text-pill-ink",
    error: "bg-warning-soft text-warning-ink",
  };
  return (
    <span
      data-testid={testId}
      data-status={status}
      className={cx("inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold", style[status])}
    >
      {integrationStatusLabel[status]}
    </span>
  );
}

// ---------- List states ----------

export function LoadingState({ label, testId }: { label: string; testId?: string }) {
  return (
    <div role="status" data-testid={testId} className="flex items-center gap-3 py-6 text-muted">
      <span aria-hidden="true" className="size-4 animate-spin rounded-full border-2 border-line border-t-accent" />
      {label}
    </div>
  );
}

export function EmptyState({ title, children, testId }: { title: string; children?: ReactNode; testId?: string }) {
  return (
    <div data-testid={testId} className="rounded-control border border-dashed border-line px-4 py-8 text-center">
      <p className="font-medium">{title}</p>
      {children ? <div className="mt-1 text-sm text-muted">{children}</div> : null}
    </div>
  );
}

export function ErrorState({
  title,
  error,
  onRetry,
  testId,
}: {
  title: string;
  error: unknown;
  onRetry?: () => void;
  testId?: string;
}) {
  return (
    <div
      role="alert"
      data-testid={testId}
      className="flex flex-wrap items-center justify-between gap-3 rounded-control border border-danger/30 bg-danger-soft px-4 py-3 text-danger"
    >
      <div>
        <p className="font-medium">{title}</p>
        <p className="text-sm">{errorMessage(error)}</p>
      </div>
      {onRetry ? (
        <button type="button" className={btn.small} onClick={onRetry}>
          Try again
        </button>
      ) : null}
    </div>
  );
}

export function InlineError({ children, testId }: { children: ReactNode; testId?: string }) {
  return (
    <p role="alert" data-testid={testId} className="text-sm text-danger">
      {children}
    </p>
  );
}
