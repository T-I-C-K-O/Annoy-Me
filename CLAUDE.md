# Kairo

Kairo is a personal adviser: it collects your tasks from Jira, Gmail and Google Chat, reminds you at the right moment, and when you reply in plain words it writes the update back everywhere. This repo is the phase 1 prototype.

Read first: `docs/ARCHITECTURE.md` (stack, modes, pipeline), `docs/DESIGN.md` (look), `packages/shared/src/index.ts` (the API contract).

## Team (subagents in `.claude/agents/`)
- `backend`: owns `apps/api`
- `frontend`: owns `apps/web`
- `tester`: owns `tests/e2e` and test files; runs after the other two

## Build plan (phase 1)
1. Run `npm install` at the root once `apps/api` and `apps/web` have their package.json files.
2. Run the **backend** and **frontend** agents in parallel. Both build against `packages/shared`; the frontend can develop against the API in mock mode.
3. When both report done, run the **tester** agent.
4. Fix what the tester reports, then verify by hand: `npm run dev`, open http://localhost:5173, complete a task, send a Quick update, undo it, trigger a morning brief in Chat.
5. Connect real accounts with `docs/SETUP.md` (written by the backend agent): Jira first, then Gmail, then Google Chat.

## Rules
- The contract in `packages/shared` changes first, then both apps. Never redefine its types in an app.
- Everything must run with no credentials (`KAIRO_MOCK=true`, `KAIRO_AI=rules`). Tests always use that mode.
- Never commit `.env`, `secrets/`, or `*.db`.
- Gmail: drafts only, never send automatically.
- Claude model for the update parser: `claude-opus-5-5`.

## Commands
- `npm run dev`: API on :4000 and web on :5173
- `npm run typecheck`, `npm test`, `npm run test:e2e`
