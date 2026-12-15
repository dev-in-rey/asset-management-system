# SharePoint pilot

The existing PostgreSQL configuration remains available. Set `ITAMS_DATA_PROVIDER=sharepoint` to use the Entra sign-in and SharePoint registry pilot. With incomplete configuration the app opens the sample workspace. The pilot reads the registry and authorized asset detail and activity. Registration is available behind a separate opt-in. Other asset commands, interactive imports, dashboard aggregation, exports, administrative audit browsing, and provisioning are still under development.

## Prepare a test tenant

1. Run `npm run sharepoint:schema` to print the declarative list and column manifest. It performs no tenant writes. An approved SharePoint administrator provisions the private Core and Finance sites and the resources in the manifest. Use the URL names as stable identifiers, enable the listed uniqueness and indexes before loading data, and configure 100 major versions as the starting policy.
2. Register one single-tenant Entra web application and distinct Core and Finance data applications. Require enterprise app assignment and configure MFA in Conditional Access for the web application. Register the web callback `http://localhost:3000/auth/confirm` for a local test or the exact HTTPS origin for a hosted environment.
3. Configure certificates for each registration. Use the SHA-256 thumbprint of the uploaded certificate and the matching PEM private key. Grant and assign Microsoft Graph selected permissions on the specific lists for each data identity. Start with read grants for the pilot. Keep site membership limited to custodian accounts.
4. Enter the values from `.env.example` in the server environment. Each `SPO_*_LIST_IDS` value is a JSON object mapping the manifest URL names for that site to their Graph list UUIDs. Use the Graph site ID for `SPO_*_SITE_ID`. Generate `ITAMS_SESSION_KEY` from at least 32 cryptographically random bytes encoded as base64url. Keep keys and any workbook paths private.
5. Use the Core site’s `Users` list to provision an active pilot user, matching `EntraIdentityKey` to the lowercase `tenant-id:object-id` from Entra. Assign a separate `AccessGrants` row keyed by `user-guid:role:department-guid-or-global`. Set the department field blank only for explicitly organization-wide roles.
6. Start Next.js and sign in at `/login`. Verify a department-scoped account can see authorized registry rows and cannot open another department’s asset by GUID. Test the Finance identity separately before granting financial views. The tenant configuration and its permissions need live acceptance testing.

Use `npm run sharepoint:verify` with the configured site and list IDs and temporary appropriate Graph access tokens in `ITAMS_SCHEMA_CORE_TOKEN` and `ITAMS_SCHEMA_FINANCE_TOKEN`. The command reads column definitions and reports drift in names, types, choices, required fields, indexes, and uniqueness. Verify native version limits and effective permissions separately in SharePoint. Provisioning and verification credentials remain separate from the app’s workload identities.

Initialize test registry rows with two-digit `QueryBucket` values from `00` to `31` using the last byte of the asset GUID modulo 32. Form `DepartmentBucket` as `department-guid:query-bucket`. Normalize `NameSearch`, `SerialSearch`, and normalized codes to trimmed uppercase NFC. Store money as a decimal string of minor units and dates without time as ISO calendar-date strings.

For registration testing in the isolated tenant, grant the Core identity write access to Assets, Asset Codes, Audit Logs, and Operations. Set `ITAMS_SHAREPOINT_REGISTRATION=true`. Provision an Operations control item with `OperationKey` set to `control:write-freeze`, a new `OperationGuid`, `Kind=control`, and `State=complete`. Any other state keeps registrations paused. If a registration fails midway, retry the original command with the same request key. Pending assets stay out of registry reads. Releasing reserved codes or recovering abandoned operations requires custodian review in this version.

## Workbook dry run

Run `npm run sharepoint:import-preview -- path/to/manifest.json`. This reads source files locally and prints source checksums, classifications, issues referenced by source number and row, and eligible acquisition totals. It opens no network connections and writes no SharePoint records. File paths are relative to the manifest.

```json
{
  "references": {
    "departments": {"IT": "00000000-0000-4000-8000-000000000001"},
    "categories": {"LAPTOP": "00000000-0000-4000-8000-000000000002"},
    "suppliers": {}
  },
  "sources": [
    {
      "source": "accounting",
      "file": "accounting.xlsx",
      "sheet": "Assets",
      "mapping": {"code": "Asset code", "name": "Equipment name", "purchase_price": "Cost", "currency": "Currency"}
    }
  ]
}
```

Keep the manifest and output outside version control if they contain organization-specific data. Preserve the original workbook files and validate source totals with both department stewards.
