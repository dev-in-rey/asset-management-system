# SharePoint deployment and cutover

## Provision staging and production

1. Run `npm run sharepoint:schema` to print the manifest. Create separate private Core and Finance sites per environment. Provision the lists and document libraries using the manifest's internal names, field types, indexes, and unique keys. Configure version history and restrict direct access to custodians. Keep financial files, rows, command plans, and audit details on the Finance site.
2. Register a single-tenant Entra web application and separate Core and Finance workload applications. Require enterprise application assignment and MFA in Conditional Access. Register the exact HTTPS callback at `/auth/confirm`. Use a separate localhost callback in staging if required.
3. Use certificates for the three app registrations. Assign each data application the required Microsoft Graph selected permissions on its lists and libraries. Verify the effective permissions for the Graph list, drive, upload and download endpoints in staging. Keep workload and provisioning credentials separate.
4. Configure the deployment using `.env.example`. Set `ITAMS_DEPLOYMENT=live`, use each site's Graph site ID and a JSON object of internal resource names to list GUIDs, and generate a random base64url session key of at least 32 bytes. Keep the keys server-side. Set `ITAMS_SHAREPOINT_REGISTRATION=true` when registration is ready.
5. Provision the first active administrator in Users with a stable `UserGuid` and a lowercase `EntraIdentityKey` of `tenant-id:object-id`. Add an active organization-wide admin grant using `user-guid:admin:global`. Use Administration to add assigned Microsoft accounts and manage grants. Manage sign-in, MFA, and account recovery in Entra.
6. Run `npm run sharepoint:verify` with temporary `ITAMS_SCHEMA_CORE_TOKEN` and `ITAMS_SCHEMA_FINANCE_TOKEN` credentials. Sign in and run **Verify connection**. The web check verifies resource access and schema from the runtime identities. The CLI checks detailed schema definitions. Prove actual write access with test commands in staging, and verify native version settings in SharePoint.
7. Provision an Operations control item with `OperationKey=control:write-freeze`, a GUID for `OperationGuid`, and `Kind=control`. Use `State=prepared` to pause app mutations and `State=complete` to allow them. Configure a once-per-minute scheduler for `/api/internal/import-worker` using `CRON_SECRET`. Configure the secure scanner URL and bearer token. The scanner receives the file and its SHA-256 and must return the matching hash and a `clean` status before parsing.

New assets derive `QueryBucket` from the last byte of their GUID modulo 32, padded to two digits. `DepartmentBucket` is the department GUID followed by a colon and the query bucket. Store monetary values as decimal strings of minor units and calendar dates as ISO date strings.

## Rehearse data migration

- Inventory the source records, identities and files before scheduling the freeze. Preserve asset and reference GUIDs, aliases, domain versions, assignments, audit history, import provenance and source hashes. Map enabled accounts to verified Entra object IDs before assigning grants.
- Use the owner-approved export to produce the normalized SharePoint cutover manifest. Run `npm run sharepoint:cutover -- path/to/manifest.json` to validate its schema and print counts. Run the same command with `--apply` against an isolated staging environment using short-lived `ITAMS_SCHEMA_CORE_TOKEN` and `ITAMS_SCHEMA_FINANCE_TOKEN` credentials. The loader stops on conflicting existing records. Include the original files by path and SHA-256, and keep the manifest and its files outside version control.
- For workbook-only intake, use `npm run sharepoint:import-preview -- path/to/workbooks.json` to review source checksums and mapping issues locally, then upload the approved CSV or XLSX files through ITAMS. Inspect, map, review, approve and confirm each source. Keep the originals and the signed-off reconciliation.
- Reconcile counts, distinct assets and codes, orphaned references, file hashes, and monetary totals by currency and date. Have Accounting and Technical Support verify representative assets, denied access, dashboard totals, reports, exports, and imports including interrupted work. Test at the expected production list sizes.

### Cutover manifest format

Use a JSON object with a `records` array and an optional `files` array. Each record contains `list`, `key`, and `fields`. Use the resource's unique indexed column name as `key` and include its value in `fields`. Each file contains `site` (`core` or `finance`), `path` relative to the manifest, destination `name`, `sha256`, and the corresponding library `fields` including `Digest`. Use the schema command for required fields. Supply already normalized GUIDs, bucket keys, amounts, and access mappings.

## Production cutover and recovery

- Freeze the source and stop its import worker. Apply the reconciled final export while ITAMS writes are paused. Verify live sign-in, route access and read-only production samples. Open writes after both teams sign off.
- Before opening writes, restore the prior deployment if checks fail. After opening writes, pause SharePoint mutations and reconcile from operation records, list versions, audit events, and the approved snapshots.
- Monitor Graph error and request IDs, throttling, backlog, leases, and operations left prepared or committed. Reuse the original request key when retrying an interrupted asset command. Inspect the operation and associated list versions before repairing an abandoned lock. Keep sensitive Finance operation plans and files in the Finance site.
- A failed import with a persisted apply plan may have completed some commands. Reconcile the operation receipts and fix the interruption before resuming that batch. Preserve file hashes, batch revisions, and the cutover archive under the organization?s retention rules.
