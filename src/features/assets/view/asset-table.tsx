import Link from 'next/link';
import type { AssetRow, Filters } from '@/features/assets/model/types';
import { Status } from '@/shared/ui/fields';

export function AssetTable({ rows, link = true }: { rows: AssetRow[]; link?: boolean }) {
  if (!rows.length) return <p className="card empty">No assets match the selected filters.</p>;
  return <div className="card table-wrap"><table><thead><tr><th scope="col">Asset</th><th scope="col">Category</th>
    <th scope="col">Department</th><th scope="col">Location</th><th scope="col">Lifecycle</th>
    <th scope="col">Record</th></tr></thead>
    <tbody>{rows.map((asset) => <tr key={asset.id}>
      <td>{link ? <Link href={`/assets/${asset.id}`}>{asset.name}</Link> : <strong>{asset.name}</strong>}
        <div className="muted">{asset.code ?? 'Code missing'}{asset.serial && ` · ${asset.serial}`}</div></td>
      <td>{asset.category}</td><td>{asset.department}</td><td>{asset.location ?? '—'}</td>
      <td><Status value={asset.archived_at ? 'archived' : asset.lifecycle}/></td>
      <td>{asset.maintenance ? <Status value="maintenance"/> : asset.incomplete ? <Status value="incomplete"/> : 'Complete'}</td>
    </tr>)}</tbody></table></div>;
}

export function filterUrl(path: string, filters: Filters, additions: Record<string, string> = {}) {
  const values = new URLSearchParams();
  for (const [key, value] of Object.entries({ ...filters, ...additions })) if (value) values.set(key,value);
  return `${path}${values.size ? `?${values}` : ''}`;
}
