# Dretva handoff

The accepted design is a desktop-first science-fiction assistant, with a fully usable phone layout. Use the implemented shell and the fictional demo as the design reference. The repository excludes personal planning notes, real workspace configuration and databases.

The product name is **Dretva**. Keep the existing database table names, session cookies, browser storage keys and planner backup format when changing display copy. Older deployments, open tabs and exported backups still use those identifiers.

## Where to work

| Area | Owning code |
| --- | --- |
| Shell, tabs, clock, notifications, settings and persistence client | `public/app.js`, `public/index.html`, `public/style.css` |
| Binary stars and Lorenz simulations | `public/lib/instrument.js`, `public/instrument.css` |
| Tasks, projects, area/context filtering, follow-ups and daily brief | `public/features/work.js` |
| Monthly billing, occurrences and dated holdings | `public/features/finance.js` |
| Private Health archive, marker series and report editor | `public/features/health.js`, `public/lib/health.js`, `server/health.js`, `api/health.js` |
| Activity aggregation, reflections, snapshot archive and text export | `public/features/reports.js` |
| Original document viewer and locally served PDF.js assets | `public/original.html`, `public/original.js`, `scripts/build.js` |
| Workspace schema, validation, authentication and revisions | `server/model.js`, `server/api.js` |
| Vercel functions and Neon persistence | `api/`, `server/vercel.js`, `server/postgres.js` |
| Local SQLite and isolated demo | `server/store.js`, `server/main.js`, `server/demo.js` |

Features receive an application object with the latest document and a versioned mutation function. Views share task, project, money and report state. Save dates in civil date form for calendar events and as instants for reminders. Financial values are integer euro cents. A bill occurrence is identified by its schedule ID plus calendar month.

## Useful next handoffs

- **Notification delivery.** Add a permissioned background channel for closed-app delivery. Preserve original deadlines when snoozing and deduplicate by task or monthly occurrence.
- **Finance.** Consider imports or historical valuation comparisons. Keep snapshots independent of billing records and avoid counting both company value and personal equity.
- **Longer-term storage.** The baseline stores a versioned JSON document. A request has an approximately 3.8 MB application limit. Normalize activity or use smaller writes as history grows. Keep optimistic conflict checks and test simultaneous desktop/phone saves.
- **Production operations.** Connect the chosen Vercel project to a dedicated database, set secrets, exercise login on a real phone and rehearse recovery from a backup. Local integration tests do not establish deployment status.

Each subsystem has domain tests under `tests/`. The browser acceptance suite exercises the real server, forms, navigation, persistence and responsive widths. User data is never needed for these checks. Health is fetched separately from the planner. Its originals stay in the authenticated database and are included in database backups. The deployed owner identity is supplied only through server settings.
