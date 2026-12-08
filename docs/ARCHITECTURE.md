# Kairo — architecture (prototype, phase 1)

Kairo is a personal adviser: it collects a person's tasks from **Jira, Gmail and Google Chat**, reminds them at the right moment (in Google Chat or the app), and when they reply in plain words it writes the update back to every source.

Phase 1 goal: prove the loop end to end for **one user**, running on a laptop.

```
 Jira ─┐                         ┌─> Jira: transition, comment, due date
 Gmail ┼─> Sync ─> Task store ─> Reminders ─> Google Chat DM / in-app chat
 Chat ─┘              ^                               │ user replies in plain words
                      │                               v
                      └──── Executor <── Update parser (Claude, or rules fallback)
                                 └─> Gmail: draft reply, label done
                                 └─> Chat: confirmation message
```

## Repo layout

```
kairo/
  packages/shared/   zod schemas + types = THE CONTRACT (src/index.ts). Both apps import "@kairo/shared".
  apps/api/          Back end (Fastify). Owner: backend agent.
  apps/web/          Front end (React). Owner: frontend agent.
  tests/e2e/         Playwright end-to-end tests. Owner: test agent.
  docs/              Architecture, setup guide.
  .claude/agents/    Agent definitions: backend, frontend, tester.
```

## Tech stack

| Layer | Choice | Why |
|---|---|---|
| Language | TypeScript everywhere, Node 22 | One language, shared types |
| Monorepo | npm workspaces | No extra tooling on Windows |
| API | Fastify 5, `tsx` for dev | Fast, typed, `inject()` makes API tests easy |
| Validation | zod 4 (shared contract) | Same schema validates API input and AI output |
| DB | Prisma + SQLite (`apps/api/prisma/dev.db`) | Zero setup now, switch to Postgres later |
| Scheduler | `node-cron` in the API process | Morning brief + nudges; move to a queue later |
| AI | `@anthropic-ai/sdk`, model `claude-opus-5-5`, `client.messages.parse` + `zodOutputFormat(UpdatePlan)` | Turns plain words into typed actions |
| Jira | Jira Cloud REST v3 via `fetch`, email + API token | Simplest auth for a prototype |
| Gmail | `googleapis` Gmail v1, OAuth 2 (user consent) | Read threads, create drafts, add labels |
| Google Chat | `googleapis` Chat v1 (app auth, service account) + `@google-cloud/pubsub` for incoming messages | Pub/Sub means no public URL needed on a laptop |
| Web | React 19, Vite, Tailwind CSS 4, TanStack Query, React Router | Fast dev, cached server state |
| Tests | Vitest (api + web), Playwright (e2e) | |

## Ports
- API: `http://localhost:4000`
- Web: `http://localhost:5173` (Vite proxies `/api` to 4000)

## Modes (must work with no credentials)
- `KAIRO_MOCK=true` (default when credentials are missing): connectors are in-memory fakes seeded with realistic tasks; every write is recorded so tests can assert on it.
- AI: if `ANTHROPIC_API_KEY` (or an `ant auth login` profile) is available and `KAIRO_AI=claude`, use Claude. Otherwise `KAIRO_AI=rules`: a small keyword parser ("done/fixed/merged" → complete, "blocked" → mark_blocked, "move to Thursday" → set_due_date, "reply/tell <name>" → draft_email_reply). E2E tests always run with `KAIRO_MOCK=true KAIRO_AI=rules` so they are deterministic and free.

## What each source does in phase 1

| Source | Reads (becomes a Task) | Writes back |
|---|---|---|
| Jira | Issues assigned to me, not Done (`/rest/api/3/search/jql`, JQL `assignee = currentUser() AND statusCategory != Done`) | Transition (by status name), comment (ADF), `duedate`, blocked = comment + label `blocked` |
| Gmail | Inbox threads from the last 7 days where the last message is not from me and I am in To:, or starred | Draft reply (never auto-send), label `Kairo/Done` + archive on complete |
| Google Chat | Not a task source in phase 1. It is the **reminder and reply channel**: Kairo DMs the user; the user's DM replies arrive via Pub/Sub and go through the same update pipeline as the in-app chat | Confirmation message in the DM thread |

## Reminder rules (phase 1)
- Morning brief at `settings.morningBriefTime`, weekdays, in the user's timezone.
- Nudge once on the due day at 15:00 for tasks still not done; one heads-up 2 days before if no change since the brief.
- Never more than `maxRemindersPerDay`; nothing in quiet hours; reminders are grouped into one message, never one per task.

## Update pipeline
1. Text arrives (in-app chat, Quick update box, or Google Chat DM).
2. Parser gets: the text, today's date + timezone, and the open tasks (id, source, ref, title, state, due). Returns an `UpdatePlan` (validated with zod).
3. Executor applies each `PlannedAction` through the matching connector, stores the previous value for undo, and records `AppliedAction` results and `ActivityEntry` rows.
4. Kairo replies in the same channel with what it changed (and asks `clarification` if set).
5. Undo reverses applied, undoable actions in reverse order.

## Security notes (prototype)
- Secrets only in `apps/api/.env` (git-ignored). Google service-account JSON goes in `apps/api/secrets/` (git-ignored).
- OAuth tokens stored in SQLite for the prototype; encrypt before any shared deployment.
- Gmail: drafts only, never send automatically.
