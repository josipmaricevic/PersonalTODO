# Dretva

Dretva is a private, desktop-first personal assistant with seven tabs, a shared action queue and a responsive phone layout. The app opens to the work that needs attention across your areas. Switch the queue between your desk, errands and calls without losing sight of a bill or promise.

![Dretva action desk showing fictional demo records](docs/screenshots/action-desk.png)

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
| Expenses | Compare monthly income with bills, loan instalments and other estimates. Track spending and receipts. |
| Net worth | Compare dated snapshots of personal assets and liabilities with a current view that projects loan balances. Figures are hidden on entry. |
| Reports | Review weeks, months or years, inspect the underlying activity, record reflections and save a dated snapshot. Reopen, refresh, copy or download a saved report. |
| Health | Archive original lab PDFs or photos, enter measured values and printed reference limits, compare readings from the same lab over time, and keep private observations. |

The header contains a playable science display. Open **Binary stars** to see a two-body orbit with equal-time markers, or switch to the [**Lorenz attractor**](docs/screenshots/lorenz.png) to watch a trajectory evolve from the convection equations. The animation respects reduced motion and pauses when it is offscreen. [Watch both simulations](docs/screenshots/science-instrument.gif).

Dretva uses the Europe/Zagreb calendar for deadlines and reports. Data is saved on the server. An expected revision protects against silent overwrites between devices. The briefing is generated locally from recorded commitments. No AI key, external analytics or banking access is needed.

## Personal routines

In **Capture task**, choose **Repeat → Weeks after completion**. Set the due date to the latest date for the first occurrence. Enter a week count for a fixed interval or add a maximum for a flexible window. For example, 2 and 3 puts a task in **Needs attention** one week before the deadline. It becomes overdue the day after the deadline.

Use **Done** or the checkbox for today. If you forgot to log a routine, choose **Done on…** in **Needs attention** or **Upcoming routines**. Pick the actual completion date, check the next date or window, then select **Save date**. Reports use the date you picked. Missed weeks never create a backlog.

To correct the latest entry, open **Completed → Change date**. This recalculates the schedule without creating another entry. The date must be after the previous completion and no later than today in Zagreb. Use **Reopen** to undo the latest completion before rescheduling. Change **Repeat** to **Does not repeat** to keep just the current task. Optional timed reminders apply to the current occurrence only.

## Plan monthly expenses and income

**Expenses → Estimated monthly expenses** includes bills due in the selected month, loan instalments, manual estimates and purchase forecasts. Expand **Bills** to see each amount and payment status. A paid bill replaces its scheduled amount in the forecast, even when paid in a different month. A scheduled bill takes precedence over an estimate with the same name and area. Separate bill schedules each count once.

Use **Bills → Add bill** with the same first and last month for a single payment. Select **Flexible due date** to show the unpaid bill on the Action desk from the day before its target date, below urgent items. It stays there until paid without generating an overdue alert.

**Expenses → Add income** records expected monthly pay from a named source. The balance compares only entered income with the expense range. To change pay for future months, set the last month of the old rate and add the new rate starting the following month. Expected income creates no deposit or change in net worth.

Use **Expenses → Add expense** for a purchase you already made. Save the date, amount and area, then use **Attach PDF** to keep the private receipt with the entry. Purchases never create a bill, task or reminder.

Use **Expenses → Monthly estimates → Add estimate** to plan a monthly amount without recording a purchase. Choose the first month and area. You can edit or remove the estimate later. It creates no bills, tasks or reminders.

For a forecast based on receipts, enter the usual number of purchases per month and optionally a higher count. **Log another** keeps the name, area and counts for a new purchase. Forecasts use the latest counts and average purchase cost for that name and area over the 12 months ending in the selected month. A manual estimate takes precedence for the same name and area from its first month onward.

**Recorded spending** includes purchases and bill payments by payment date. A bill due in March and paid in April appears once in March’s forecast and once in April’s recorded spending. The app keeps those totals separate. Avoid logging a bill payment again as a purchase.

### Project a loan balance

Save the outstanding principal as a liability in **Net worth**, with the balance date from the bank. In **Expenses**, add or edit the existing monthly estimate for the instalment. Set the first payment month after the reported balance, choose **Link to liability**, and enter the nominal annual interest rate and payment day.

The Action desk and **Net worth → Current** recalculate in Zagreb time, including payments that fell due while Dretva was closed. **Reveal** shows the next payment split and estimated remaining balance. Each month’s interest is the opening principal times the annual rate divided by 12, rounded to cents. Principal falls by the rest of the instalment. The final payment is capped at the remaining debt plus interest.

From the due date, **Spending to date** includes the full estimated instalment. A logged purchase in that month or a paid bill for that month with the same name and area replaces it. The calculation creates no bank transactions, paid records, tasks or reminders.

Projections assume on-time payments, unchanged terms, and no separate fees in the instalment. To reconcile a statement, use **Copy to new snapshot**, keep the linked liability, and enter the updated balance and valuation date. A zero balance stops future instalments. Dated snapshots always retain the saved figures. Changing the estimate’s terms recalculates projections, so use a fresh balance when the rate or payment changes.

## Track lab reports

[Preview the Health trends screen with fictional data](docs/screenshots/health-trends.png).

Open **Health → Add report** and enter the laboratory and date printed on the report. Attach the original PDF, JPEG or PNG (up to 3 MiB), then enter the measurements you want to follow. You may save the original first and add measurements later. For the next visit, open the previous report and use **Repeat panel** to copy just the laboratory, measurement names and units. Values and reference ranges start blank. **Open original** opens a private reader with page controls and copyable text for text-based PDFs. Scans can be viewed. There is no OCR or automatic diagnosis.

**Trends** groups readings by measurement, laboratory and unit. It keeps qualified results such as `<5` and ambiguous number formats in the source report. Each plotted value links back to its report. Reference flags use the limits entered from that specific report. Use the notes to record your own observations and questions. See [MedlinePlus on comparing lab results](https://medlineplus.gov/lab-tests/how-to-understand-your-lab-results/) for background.

The archive highlights results outside the printed limits. Select a numeric measurement to go straight to its history. A single date establishes a baseline. Text findings such as a culture result remain in the report.

### Import a reviewed transcription with its PDF

Keep the transcription, original and generated package in a private folder outside Git. The JSON transcription contains `title`, `lab`, `date` (YYYY-MM-DD), `notes` and `results`. Each result has five strings named `name`, `value`, `unit`, `low` and `high`. Preserve the lab’s precision, leave unavailable fields empty and compare with the rendered pages, including image-only text.

Run `node scripts/pack-health.js fields.json original.pdf package.json` locally. The package contains unencrypted medical information. In **Health → Import report**, select the package, review the draft, then choose **Save report**. Dretva checks the PDF digest locally and again against the stored original. It rejects a repeated import with the same ID or matching title, date and lab. Delete the temporary package when finished.

## Deploy on Vercel

Use the repository root, Node.js 24 and the committed Vercel configuration. The site serves `dist/` and the private API functions live in `api/`. The hosted workspace uses Neon Postgres. Set **DATABASE_URL**, **SWITCHBOARD_OWNER_EMAIL** and **SWITCHBOARD_PASSWORD** in the project environment before opening the app. Existing deployments keep the same environment variables after the rename. Missing settings leave private data inaccessible. See [the deployment and recovery guide](docs/deployment.md) for the setup, verification steps and backup options.

## Verification

```sh
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

The browser suite uses a disposable database. To use an installed Chromium browser instead, set `CHROME_BIN` to its executable. To run the optional PostgreSQL integration, make the Docker image `postgres:17-alpine` available, then run `SWITCHBOARD_TEST_POSTGRES=1 npm test`. This checks the actual SQL and Neon driver against a disposable PostgreSQL instance.

## Boundaries

Reminders fire while the app is open. An optional system notification keeps task details off the lock screen. Closed-app push and scheduled emails are future work. Workspaces and snapshots are manual records. The app does not fetch valuations or move money. The hosted app accepts one configured email and password. There is no signup. The planner uses an optimistic whole-workspace save. Health records have separate revisions and original files. See the [implementation handoff](docs/handoff.md) for extension points.

### Original bill PDFs

In **Bills**, open the payment’s register month and select **View original PDF** under its name. For a payment without an original, choose **Attach PDF** (up to 3 MiB). Each link belongs to one payment month. If a statement covers several instalments, the same file can be attached to each one and is stored once. Paid entries keep their links. Hosted originals require the owner’s session on each device. The viewer supports paging, zoom and downloading the original bytes.

For several originals that have already been matched, select **Import matched PDFs** in Bills. Choose the private `.dretva` package and review its payment list. **Attach originals** checks the live matches again, attaches each PDF and verifies the returned bytes. Repeating an import is safe. A different existing PDF is never replaced. Packages contain private documents and belong outside source control.
