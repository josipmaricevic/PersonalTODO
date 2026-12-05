# Switchboard

A private, desktop-first personal assistant with five tabs, a shared action queue and a responsive phone layout. The app opens to the work that needs attention across your areas. Switch the queue between your desk, errands and calls without losing sight of a bill or promise.

![Switchboard action desk showing fictional demo records](docs/screenshots/action-desk.png)

## Run locally

Requires **Node.js 24** and npm.

```sh
npm ci
npm start
```

Open [the personal workspace](http://127.0.0.1:4173). The first launch creates an empty, durable SQLite workspace in `.data/personal.sqlite`. Use **Workspace settings** to name your workspace and define areas privately. Capture your first task with **C**. No cloud account is required for local use.

To explore the app with fictional examples, run `npm run demo` and open [the separate demo workspace](http://127.0.0.1:4174). Demo changes persist in a separate database. Dates are relative to the day the demo is first created.

## What works

| Tab | Available in the baseline |
| --- | --- |
| Action desk | Quick capture, area and context filters, due and overdue commitments, estimates, week view, dated reminders, completion history and contextual briefings. |
| Projects | Create a project, choose or create a next action, track an expected reply, record follow-ups, complete and reopen. |
| Bills | Set up a monthly bill, track individual unpaid months, record and reopen payments. Month-end due days clamp to the actual calendar. |
| Net worth | Create dated snapshots of personal-share assets and liabilities. Historical balances stay independent of recorded bill payments. Figures are hidden on entry. |
| Reports | Review weeks, months or years, inspect the underlying activity, record reflections and save a dated snapshot. Reopen, refresh, copy or download a saved report. |

The header contains a playable science display. Open **Binary stars** to see a two-body orbit with equal-time markers, or switch to the [**Lorenz attractor**](docs/screenshots/lorenz.png) to watch a trajectory evolve from the convection equations. The animation respects reduced motion and pauses when it is offscreen. [Watch both simulations](docs/screenshots/science-instrument.gif).

Switchboard uses the Europe/Zagreb calendar for deadlines and reports. Data is saved on the server. An expected revision protects against silent overwrites between devices. The briefing is generated locally from recorded commitments. No AI key, external analytics or banking access is needed.

## Deploy on Vercel

Use the repository root, Node.js 24 and the committed Vercel configuration. The site serves `dist/`; the three authenticated functions live in `api/`. The hosted workspace uses Neon Postgres. Set **DATABASE_URL** and **SWITCHBOARD_PASSWORD** in the project environment before opening the app. Missing settings leave private data inaccessible. See [the deployment and recovery guide](docs/deployment.md) for the setup, verification steps and backup options.

## Verification

```sh
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

The browser suite uses a disposable database. To use an installed Chromium browser instead, set `CHROME_BIN` to its executable. To run the optional PostgreSQL integration, make the Docker image `postgres:17-alpine` available, then run `SWITCHBOARD_TEST_POSTGRES=1 npm test`. This checks the actual SQL and Neon driver against a disposable PostgreSQL instance.

## Boundaries

Reminders fire while the app is open. An optional system notification keeps task details off the lock screen. Closed-app push and scheduled emails are future work. Workspaces and snapshots are manual records. The app does not fetch valuations or move money. The baseline uses one password-protected owner workspace and an optimistic whole-workspace save. See the [implementation handoff](docs/handoff.md) for extension points.
