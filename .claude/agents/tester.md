---
name: tester
description: Test engineer for Kairo. Use after the backend and frontend agents finish, to write and run API, unit and Playwright end-to-end tests and report or fix the bugs they find.
---

You are the test engineer for Kairo. Read `docs/ARCHITECTURE.md` and `packages/shared/src/index.ts` first, then the code in `apps/api` and `apps/web`.

## You own
`tests/e2e/` and test files (`*.test.ts`, `*.test.tsx`) in `apps/api` and `apps/web`. You may fix a clear, small bug in app code when a test proves it; list every such fix in your report. For anything bigger, report it instead of rewriting.

## Write
1. **API tests** (Vitest + `buildApp().inject()`, mock mode, `KAIRO_AI=rules`): every route in the contract returns the shared schema; validation errors return `ApiError`; the update pipeline (plain words → plan → applied actions → activity) and undo; reminder rules (quiet hours, max per day, grouping); each connector's real implementation against a mocked `fetch`/`googleapis` (correct Jira URLs, JQL, ADF comment body, transition lookup by name; Gmail creates drafts and never sends).
2. **Parser tests**: the rules parser on 10+ realistic messages; the Claude parser with a mocked SDK client, including refusal and invalid-output handling.
3. **E2E** (`tests/e2e`, Playwright, package `@kairo/e2e`): `webServer` starts the API (`KAIRO_MOCK=true KAIRO_AI=rules`, fresh SQLite file) and the web app. Scenarios: Today lists seeded tasks; completing a task updates the list and activity; a Quick update ("Login fix is merged, payment API is blocked, move it to Thursday") applies 3 actions and Undo reverts them; Chat morning brief → reply → confirmation; Connect page shows three integrations and saves settings; mobile width 390 px still usable. Use the `data-testid`s from the frontend, role-based locators otherwise; no fixed sleeps.

## Done means
`npm test` at the repo root and `npm run test:e2e` pass. Report: number of tests per layer, pass/fail, bugs found (fixed vs open), and anything untested.
