# Deploy Switchboard on Vercel

## First production deployment

1. **Prepare the database.** Create a dedicated Neon Postgres project and copy its connection string, including the TLS settings. You can use [Neon on the Vercel Marketplace](https://vercel.com/marketplace/neon) or an existing Neon account. Do not reuse the development database. The database role must be able to create the app tables. The app creates them automatically.
2. **Import the repository.** Open [Vercel’s New Project screen](https://vercel.com/new), choose the GitHub repository and select the production branch `main`. Use the repository root, the **Other** framework preset, and **Node.js 24.x**. The committed `vercel.json` sets the build to `npm run build` and the output to `dist`. The `api/` directory supplies the Node functions.
3. **Configure the owner before deploying.** Under **Environment Variables**, add the three server-side values below to **Production**. Do not prefix any with `PUBLIC_` or `NEXT_PUBLIC_`. No signup, invitations, email delivery or OAuth provider is needed. The configured mailbox and password are the sole app credentials.

   | Variable | Production value |
   | --- | --- |
   | `DATABASE_URL` | The dedicated Neon connection string. Check the name if the integration added a prefixed variable. |
   | `SWITCHBOARD_OWNER_EMAIL` | The single intended owner’s email address. A domain or a list of addresses is rejected. |
   | `SWITCHBOARD_PASSWORD` | A new, long, randomly generated password saved in your password manager. |

4. **Deploy.** Click **Deploy**, then open the HTTPS production URL in a private browser window. A sign-in page should appear. Before signing in, visiting `/api/workspace` and `/api/health` should return HTTP **401**. A **503** means a setting is missing, invalid, or the database is unavailable. After changing environment settings, create a new deployment for the changes to take effect. [Vercel environment variable guide](https://vercel.com/docs/environment-variables).
5. **Verify before adding sensitive records.** Try a different email with the correct password and confirm it is rejected. Sign in as the configured owner, save one fictional lab report and reopen its original on a second signed-in device. Copy that original’s URL into a signed-out private window and check that access is refused. Delete the fictional record before adding real data.

## Access and preview deployments

The owner email is compared case-insensitively on the server. Sessions use host-only, HttpOnly, SameSite Strict cookies, with Secure required on production HTTPS. Logout revokes the database session. Changing the password or owner invalidates existing cookies on the new deployment. Retire or protect older deployments with old credentials if they could still access the same database. Keep secrets in the Vercel dashboard.

Leave the three variables **unset for Preview** unless testing sign-in with a separate, empty database and separate credentials. Never connect preview code to production health data, or branch production data into a preview. The static sign-in interface can load without credentials. The API cannot return private records until all required settings are present and sign-in succeeds.

Local development uses SQLite and binds to loopback by default. Local sessions without credentials are intended for a trusted computer. To require sign-in there as well, start with both owner variables in the process environment. Do not expose the unprotected local server through a proxy. More about the platform in [Vercel’s Node runtime documentation](https://vercel.com/docs/functions/runtimes/node-js) and [Neon’s serverless driver documentation](https://neon.com/docs/serverless/serverless-driver).

## Backup and recovery

Use **Export planner JSON** for a copy of the planner. It excludes Health records and original files. It includes reflections and financial values even when amounts are masked on screen. Store it privately. Browser masking is a viewing preference.

For local SQLite, `npm run backup -- /path/to/new-file.sqlite` creates a consistent database backup including Health records and original files. To recover a SQLite backup, stop the app, put the backup into a **new data directory** as `personal.sqlite`, then launch with `SWITCHBOARD_DATA_DIR=/path/to/new-directory npm start`. This avoids mixing the recovered database with write-ahead logs from a different one.

To recover an exported JSON workspace locally, use `npm run restore -- /path/to/export.json /path/to/new-directory`, then start with the same data-directory setting. This validates the data and refuses to replace an existing database.

Use Neon's database backups or branch restore for the hosted database. A safe recovery rehearsal uses a separate database branch and a separate Vercel preview. Check a saved review, a bill payment, a dated holding and a lab report with its original file before switching the production connection. No private records or database backups belong in Git.
