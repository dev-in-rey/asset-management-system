# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Accounting and Technical staff are equally important. Both work from a shared IT asset register and need clear handoffs when a record requires input from the other team. Accounting staff maintain financial records and reconcile imports. Technical staff maintain inventory, assignments, equipment condition, and maintenance records. Administrators manage access and review the audit log.

## Product Purpose

ITAMS is an internal IT asset management system. It gives both teams a common record of each asset throughout its lifecycle. Staff should be able to identify an asset, see the details their role permits, and tell what needs attention and which team should act next.

## Positioning

One asset record links Accounting’s financial details with Technical’s assignment, condition, and maintenance history. Role and department grants determine access. Workbook import and reconciliation workflows help teams bring existing records into the shared register.

## Operating Context

Staff use the dashboard and asset registry to review inventory and identify incomplete records. Accounting and Technical import records from CSV or Excel workbooks and resolve items that need reconciliation. Reporting provides financial and operational views according to the user’s access.

## Capabilities and Constraints

- Track assets through registration, inventory, deployment, maintenance, retirement, and disposal.
- Keep financial and technical fields scoped to the appropriate grants. Preserve department scope where it applies.
- Maintain a history of asset changes and an audit log for administrative review.

## Brand Commitments

Use ITAMS as the product name. The application metadata uses Centralized IT Asset Management System.

## Evidence on Hand

- `src/app/setup/page.tsx` provides a read-only dashboard populated with sample inventory and asset records.
- `tests/workbook.test.ts` and `tests/sharepoint.test.ts` capture supported workbook and SharePoint behavior.

## Product Principles

1. Give Accounting and Technical equal priority in shared workflows.
2. Keep both teams working from a common asset record and preserve role-based access to its details.
3. Make the next action and the team responsible for it clear when a record is incomplete or needs reconciliation.
