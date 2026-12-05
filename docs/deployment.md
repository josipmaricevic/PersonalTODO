# Vercel deployment and recovery

## Deployment

1. Import the Git repository into Vercel. Use the root directory and Node.js 24. The Other framework preset, build command and static output are set by `vercel.json`.
2. Connect a dedicated Neon PostgreSQL database through the Vercel Marketplace or an existing Neon project. Put its connection string in the server-only `DATABASE_URL` variable. The role needs permission to create the three Switchboard tables in its database. Initialization is idempotent and serialized across cold starts.
3. Set `SWITCHBOARD_PASSWORD` to a strong, unique password in the Vercel environment. Keep it out of the repository. No client-prefixed environment variables are used. If enabling preview deployments, give previews their own Neon branch and password. Leave the variables unset for previews that should have no private workspace.
4. Deploy. Visit the deployment using HTTPS, sign in and open Workspace settings. Create an area, capture a task, refresh and check the same task on a second device. Sign out and confirm a private API request returns 401.

The Node functions share PostgreSQL state, including session revocation and login throttling. The session cookie is HTTP-only, host-only, SameSite Strict and secure on HTTPS. Rotating the workspace password invalidates existing sessions. API responses cannot be cached. The workspace remains inaccessible when credentials are missing or the database cannot be reached.

The local HTTP server binds to loopback by default. Local SQLite is only for local use. An explicitly configured external origin requires a password and a TLS-terminating reverse proxy. Do not expose the unprotected local server through a proxy. More about the platform in [Vercel's Node runtime documentation](https://vercel.com/docs/functions/runtimes/node-js) and [Neon's serverless driver documentation](https://neon.com/docs/serverless/serverless-driver).

## Backup and recovery

Use **Export backup** for a private JSON copy of the complete workspace. It includes reflections and financial values even when amounts are masked on screen. Store it privately. Browser masking is a viewing preference.

For local SQLite, `npm run backup -- /path/to/new-file.sqlite` creates a consistent backup. To recover a SQLite backup, stop the app, put the backup into a **new data directory** as `personal.sqlite`, then launch with `SWITCHBOARD_DATA_DIR=/path/to/new-directory npm start`. This avoids mixing the recovered database with write-ahead logs from a different one.

To recover an exported JSON workspace locally, use `npm run restore -- /path/to/export.json /path/to/new-directory`, then start with the same data-directory setting. This validates the data and refuses to replace an existing database.

Use Neon's database backups or branch restore for the hosted database. A safe recovery rehearsal uses a separate database branch and a separate Vercel preview. Check a previously saved report, a bill payment and a dated holding before switching the production connection. No private records or database backups belong in Git.
