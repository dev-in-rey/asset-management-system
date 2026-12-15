import type { AuditRecord } from '@/features/assets/model/types';
import { labelize } from '@/shared/ui/fields';

export function AuditTable({ rows }: { rows: AuditRecord[] }) {
  if (!rows.length) return <p className="card empty">There are no visible activity records.</p>;
  return <div className="card table-wrap"><table><thead><tr><th>Time (UTC)</th><th>Action</th><th>Actor and roles</th><th>Changes</th></tr></thead>
    <tbody>{rows.map((event) => <tr key={event.id}><td>{new Date(event.occurred_at).toISOString().slice(0,19).replace('T',' ')}</td>
      <td>{event.action.replaceAll('_',' ')}</td><td>{event.actor_name ?? event.actor_id ?? 'System'}<br/>
        <span className="muted">{event.actor_roles.map(labelize).join(', ')}</span></td>
      <td><details><summary>View event</summary><p className="muted">Record {event.target_id ?? '—'} · Request {event.request_id ?? '—'}</p>
        <strong>Previous</strong><pre>{JSON.stringify(event.previous,null,2)}</pre>
        <strong>Updated</strong><pre>{JSON.stringify(event.updated,null,2)}</pre></details></td></tr>)}</tbody></table></div>;
}
