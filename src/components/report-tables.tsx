import type { FinancialReport } from '@/modules/reports';

export function day(value: unknown) {
  return value == null ? '—' : value instanceof Date ? value.toISOString().slice(0,10) : String(value).slice(0,10);
}

export function FinanceTable({ rows }: { rows: FinancialReport[] }) {
  if (!rows.length) return <p className="card empty">No financial records match this selection.</p>;
  return <div className="card table-wrap"><table><thead><tr><th>Currency</th><th>Balance date</th><th>Assets</th>
    <th>Opening balances</th><th>Acquisition cost</th><th>Accumulated depreciation</th><th>Net book value</th></tr></thead>
    <tbody>{rows.map((row) => <tr key={row.currency + day(row.as_of)}>
      <td>{row.currency}</td><td>{day(row.as_of)}</td><td>{row.asset_count}</td><td>{row.balance_count}</td>
      <td>{row.purchase_cost ?? '—'}</td><td>{row.accumulated ?? '—'}</td><td>{row.net_value ?? '—'}</td>
    </tr>)}</tbody></table></div>;
}
