# ITAMS

ITAMS gives Accounting and Technical Support a shared asset registry. The Next.js app uses Microsoft Entra ID for sign-in and SharePoint Online for records and workbook files.

## Run locally

Use Node.js 24 LTS. Run `npm ci` and `npm run dev`, then open `http://localhost:3000`. An unconfigured local app opens the read-only sample workspace.

Run `npm run lint`, `npm run typecheck`, `npm test`, and `npm run build` before deployment. The automated tests use fixtures and mocked Graph responses. Use an isolated SharePoint tenant or staging sites to verify live behavior.

See the [SharePoint deployment and cutover guide](docs/sharepoint.md) for the list manifest, workload identities, import worker, migration, and production checks.
