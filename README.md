# ITAMS

ITAMS connects Accounting and Technical Support records under one asset ID. The application uses Next.js and PostgreSQL with Supabase Auth and private Storage.

The SharePoint refactor adds an opt-in read-only pilot. See [SharePoint pilot setup and status](docs/sharepoint-pilot.md).

## Run locally

Install Node.js 24 LTS or use the workspace’s portable Node runtime if present. Run `npm ci` and `npm run dev` from the project folder. Open `http://localhost:3000`. With no credentials, the application opens a read-only dashboard containing sample data.

`npm run lint`, `npm run typecheck`, `npm test`, and `npm run build` verify the application. The integration tests run the SQL migrations against embedded PostgreSQL and exercise the restricted roles, asset commands, and example imports without Docker or cloud credentials.

## Configure a live environment

1. Create IT-approved Supabase projects for staging and production. For local live development use Supabase CLI and Docker. Run `supabase start` followed by `supabase db reset` for a fresh local database. Apply the versioned migrations to hosted environments through the migration identity after testing them in staging.
2. In Supabase Auth, turn off public sign-up, enable authenticator-app enrollment and verification, and configure organizational SMTP and the allowed callback `https://your-itams-domain/auth/confirm`. Use a 15-minute access token lifetime. Set the invite and recovery templates to target the app directly with the Supabase token hash. Configure the site URL and callback independently for each environment.

   ```html
   <a href="{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=invite">Accept invitation</a>
   <a href="{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=recovery">Reset password</a>
   ```

3. Create or invite the first authorized administrator through Supabase Auth and record the user’s Auth UUID. As the database owner, open a protected `psql` session, set the five variables listed in [provision.sql](supabase/provision.sql) with `\set`, and run `\i supabase/provision.sql`. Use `\password` interactively for each login role. Bootstrap is a one-time operation per environment. The app and worker must each use their own non-owner connection. Verify the runtime roles have neither membership in privileged Postgres roles nor `BYPASSRLS`.
4. Copy `.env.example` to `.env.local` for development. Set separate production and staging values in Vercel. Use the approved app origin and email domain. Use TLS-verified connection URLs for the application and worker. For a local-only database, explicitly add `sslmode=disable` to the loopback connection. Keep database credentials, the Supabase secret key, and the worker bearer token server-side. Rotate these using the organization’s credential process.
5. Point `IMPORT_SCANNER_URL` at an approved HTTPS malware scanning gateway. It receives the file bytes via POST, the `Authorization: Bearer …` credential, and the `X-File-SHA256` digest. It returns `{"status":"clean","sha256":"…"}` for a verified clean file or `{"status":"infected","sha256":"…"}`. Uploads remain in the private quarantine bucket and the worker fails closed if the scanner is unavailable or rejects the file. The database migration creates the bucket. Configure Vercel Cron to call the checked-in worker endpoint every minute with `CRON_SECRET`. For a local worker check, send the same bearer token to `/api/internal/import-worker` from your local terminal.
6. Sign in as the first administrator, set up MFA, add master data, and invite Accounting and Technical Support users. Grant Viewer and Export access explicitly, using department scopes where needed. Financial fields and Accounting workbook rows require the appropriate grants even for administrators. For a managed MFA reset, IT should verify identity, disable the ITAMS account, revoke Auth sessions, reset the authenticator within the approved Auth administration workflow, reactivate the account, and record the recovery.

Keep the `itams` schema outside all exposed Supabase Data API schemas. The app uses server-side SQL for business data. Keep preview deployments on isolated configuration and sample data.

## Import and cutover

Upload the original CSV or XLSX into a batch, scan it, select the worksheet, and map columns from the first row. Use reference codes for departments, categories, suppliers, employees, and locations. Use ISO dates for CSV, exact currency codes, and text cells for identifiers that contain leading zeros. The original file and row values are retained. Resolve or defer ambiguous rows; a department owner approves the exact preview and an administrator confirms it. The worker applies the approved rows in bounded transactions and exposes committed, failed, skipped, and deferred outcomes. Repeated content is checked against earlier applied rows.

Validate staging against source counts, aliases, distinct assets, and approved values by currency and date. Obtain Accounting and Technical Support sign-off before freezing workbook edits and applying the final batch. Record any unresolved rows by owner. Preserve read-only workbook snapshots under the organization’s retention rules.

## Production operations

- Alert on failed or stalled import jobs, repeated permission failures, database pool saturation, error rate, backup age, and spend. Monitor that the worker is running and that the scanner can reach its upstream malware definitions.
- Use approved database backups and copy Storage objects separately to restricted, encrypted backup storage. Keep file checksums and a manifest of the restored objects. Rehearse database, account, and file recovery in an isolated environment before cutover.
- Use backward-compatible migrations and staged releases. A code rollback can use the previous deployment. Recover import mistakes through audited correction and reconciliation by batch. Use database restoration for a declared recovery incident.
- Depreciation reports use the latest approved opening balance per asset and show its date and coverage. Live policy calculations, attachments, advanced approvals, and native XLSX export are future release items.
