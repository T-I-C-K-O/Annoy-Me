import type { ReactNode } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router";
import type { TaskView } from "@kairo/shared";
import { useIntegrations, useMe } from "../queries";
import { IntegrationStatusPill, SourceDot, cx } from "./ui";

export const viewTitles: Record<TaskView, string> = {
  today: "Today",
  week: "This week",
  waiting: "Waiting on others",
  done: "Done",
};

const taskViews: TaskView[] = ["today", "week", "waiting", "done"];

export function parseView(value: string | null): TaskView {
  return value === "week" || value === "waiting" || value === "done" ? value : "today";
}

const navItem = (active: boolean) =>
  cx(
    "flex min-h-11 items-center rounded-control px-3 text-sm font-medium transition-colors",
    active ? "bg-accent-soft text-accent-ink" : "text-ink hover:bg-ground",
  );

function Logo() {
  return (
    <Link to="/" className="flex items-center gap-2.5 rounded-control" aria-label="Kairo, go to Today">
      <span
        aria-hidden="true"
        className="flex size-9 items-center justify-center rounded-[10px] bg-accent font-display text-lg font-bold text-white"
      >
        K
      </span>
      <span className="font-display text-xl font-semibold tracking-tight">Kairo</span>
    </Link>
  );
}

function SectionLabel({ children, id }: { children: ReactNode; id: string }) {
  return (
    <h2 id={id} className="px-3 pb-1 pt-4 text-xs font-semibold uppercase tracking-wide text-muted">
      {children}
    </h2>
  );
}

function ConnectedSources() {
  const integrations = useIntegrations();
  return (
    <section aria-labelledby="sources-heading">
      <SectionLabel id="sources-heading">Connected sources</SectionLabel>
      {integrations.isPending ? (
        <p role="status" className="px-3 py-2 text-sm text-muted">
          Loading sources...
        </p>
      ) : integrations.isError ? (
        <p role="alert" className="px-3 py-2 text-sm text-danger">
          I couldn't load your sources.
        </p>
      ) : (
        <ul className="flex flex-col gap-0.5">
          {integrations.data.map((i) => (
            <li key={i.id} data-testid={`side-source-${i.id}`} className="flex min-h-9 items-center gap-2 px-3 text-sm">
              <SourceDot source={i.id} />
              <span className="flex-1">{i.name}</span>
              <IntegrationStatusPill status={i.status} />
            </li>
          ))}
        </ul>
      )}
      <NavLink to="/connect" data-testid="nav-connect" className={({ isActive }) => cx(navItem(isActive), "mt-1 text-accent")}>
        + Connect a tool
      </NavLink>
    </section>
  );
}

export function SideMenu() {
  const location = useLocation();
  const onTaskPage = location.pathname === "/";
  const currentView = parseView(new URLSearchParams(location.search).get("view"));

  return (
    <aside
      data-testid="side-menu"
      className="border-b border-line bg-surface px-4 py-4 md:sticky md:top-0 md:h-screen md:w-64 md:shrink-0 md:overflow-y-auto md:border-b-0 md:border-r md:px-3 md:py-6"
    >
      <div className="px-1 md:px-3">
        <Logo />
      </div>
      <nav aria-label="Main" className="mt-4">
        <ul className="flex flex-wrap gap-1 md:flex-col">
          {taskViews.map((view) => {
            const active = onTaskPage && currentView === view;
            return (
              <li key={view}>
                <Link
                  to={view === "today" ? "/" : `/?view=${view}`}
                  data-testid={`nav-${view}`}
                  aria-current={active ? "page" : undefined}
                  className={navItem(active)}
                >
                  {viewTitles[view]}
                </Link>
              </li>
            );
          })}
          <li className="md:mt-2">
            <NavLink to="/chat" data-testid="nav-chat" className={({ isActive }) => navItem(isActive)}>
              Chat
            </NavLink>
          </li>
          <li>
            <NavLink to="/activity" data-testid="nav-activity" className={({ isActive }) => navItem(isActive)}>
              Activity
            </NavLink>
          </li>
        </ul>
      </nav>
      <ConnectedSources />
    </aside>
  );
}

export function MockBanner() {
  const me = useMe();
  if (!me.data?.mockMode) return null;
  return (
    <div
      data-testid="mock-banner"
      role="note"
      className="border-b border-panel bg-panel px-4 py-2.5 text-sm text-panel-ink sm:px-8"
    >
      <strong className="font-semibold text-white">Mock mode.</strong> Kairo is using sample tasks. Nothing is written to
      your real Jira, Gmail or Google Chat.
      {me.data.aiMode === "rules" ? " Updates are read by the simple rules parser, not Claude." : null}
    </div>
  );
}

export function Layout() {
  return (
    <div className="min-h-screen md:flex">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-10 focus:rounded-control focus:bg-surface focus:px-4 focus:py-2"
      >
        Skip to content
      </a>
      <SideMenu />
      <div className="min-w-0 flex-1">
        <MockBanner />
        <main id="main" tabIndex={-1} className="mx-auto max-w-5xl px-4 py-6 sm:px-8 sm:py-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
