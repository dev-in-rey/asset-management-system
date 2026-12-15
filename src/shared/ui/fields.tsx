import type { ComponentProps, ReactNode } from 'react';

export function Field({ label, wide, ...props }: ComponentProps<'input'> & { label: string; wide?: boolean }) {
  return <label className={`field ${wide ? 'wide' : ''}`}>{label}<input {...props}/></label>;
}

export function Select({ label, values, blank = 'Select…', wide, ...props }: ComponentProps<'select'> & {
  label: string; values: readonly (string | { id: string; name: string })[]; blank?: string | false; wide?: boolean;
}) {
  return <label className={`field ${wide ? 'wide' : ''}`}>{label}<select {...props}>
    {blank && <option value="">{blank}</option>}
    {values.map((item) => typeof item === 'string'
      ? <option key={item} value={item}>{labelize(item)}</option>
      : <option key={item.id} value={item.id}>{item.name}</option>)}
  </select></label>;
}

export function TextArea({ label, ...props }: ComponentProps<'textarea'> & { label: string }) {
  return <label className="field wide">{label}<textarea {...props}/></label>;
}

export function Check({ label, ...props }: ComponentProps<'input'> & { label: string }) {
  return <label className="check"><input type="checkbox" value="true" {...props}/>{label}</label>;
}

export function pick(items: { id: string; code: string; name: string; active: boolean }[], selected?: string | null) {
  return items.filter((item) => item.active || item.id === selected)
    .map((item) => ({ id: item.id, name: `${item.name} (${item.code})` }));
}

export function labelize(value: string) {
  return value.replaceAll('_', ' ').replace(/^./, (letter) => letter.toUpperCase());
}

export function PageHead({ title, description, children }: { title: string; description?: string; children?: ReactNode }) {
  return <div className="page-head"><div><h1>{title}</h1>{description && <p>{description}</p>}</div>
    {children && <div className="actions no-print">{children}</div>}</div>;
}

export function Status({ value }: { value: string }) {
  const color = ['deployed','inventory','working','complete','applied','active'].includes(value) ? 'green'
    : ['registered','review','parsing','queued','deferred','retired'].includes(value) ? 'amber'
      : ['conflict','failed','invalid','disposed','archived'].includes(value) ? 'red' : '';
  return <span className={`tag ${color ? `tag-${color}` : ''}`}>{labelize(value)}</span>;
}

export function DataGrid({ entries }: { entries: [string, ReactNode][] }) {
  return <dl className="data-grid">{entries.map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value ?? '—'}</dd></div>)}</dl>;
}
