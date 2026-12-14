import Link from 'next/link';
import { requireActor } from '@/modules/auth';
import { hasGrant, identity } from '@/modules/assets';
import { listImports } from '@/modules/imports';
import { PageHead, Status } from '@/components/fields';
import { ImportUpload } from '@/components/import-upload';
import { day } from '@/components/report-tables';

export const metadata = { title:'Imports' };
export default async function Imports({ searchParams }: { searchParams:Promise<{queue?:string}> }) {
  const actor = await requireActor();
  const [{grants},{queue}] = await Promise.all([identity(actor),searchParams]);
  const sources = ['accounting','technical'].filter((source) => hasGrant(grants,source) || hasGrant(grants,'admin'));
  if (!sources.length) return <p className="notice error">Import access is limited to Accounting, Technical Support, and administrators.</p>;
  const issues = queue==='1';
  const batches = await listImports(actor,issues);
  return <>
    <PageHead title={issues ? 'Reconciliation workspace' : 'Spreadsheet imports'}
      description={issues ? 'Review records whose identity or values need a department decision.' : 'Upload existing equipment files, map columns, and review proposed changes before applying them.'}>
      <Link className="btn" href={issues ? '/imports' : '/imports?queue=1'}>{issues ? 'All imports' : 'Open reconciliation queue'}</Link>
    </PageHead>
    {!issues && <section className="card pad"><h2 className="mb-3">Upload source file</h2>
      <ImportUpload sources={sources}/><p className="muted mt-3">Use a UTF-8 CSV or XLSX file with unique column headings in row 1. Maximum 20 MB and 25,000 data rows.</p></section>}
    <section className="section"><div className="section-title"><h2>{issues ? 'Batches with open issues' : 'Import history'}</h2></div>
      {batches.length ? <div className="card table-wrap"><table><thead><tr><th>File</th><th>Source</th><th>Uploaded</th><th>Status</th><th>Rows</th><th>Open issues</th></tr></thead>
        <tbody>{batches.map((batch) => <tr key={batch.id}><td><Link href={`/imports/${batch.id}${issues ? '?issues=1' : ''}`}>{batch.filename}</Link></td>
          <td>{batch.source==='accounting' ? 'Accounting' : 'Technical Support'}</td><td>{day(batch.created_at)}</td><td><Status value={batch.state}/></td>
          <td>{batch.row_count}</td><td>{batch.open_issues}</td></tr>)}</tbody></table></div>
        : <p className="card empty">{issues ? 'No batches currently require reconciliation.' : 'Upload a source file to start your first import.'}</p>}
    </section>
  </>;
}
