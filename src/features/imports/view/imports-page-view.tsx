import Link from 'next/link';
import { PageHead, Status } from '@/shared/ui/fields';
import { ImportUpload } from '@/features/imports/view/import-upload';
import { day } from '@/shared/ui/format';
import type { ImportBatch } from '../model/imports';

export function ImportsView({ issues, sources, batches }: { issues: boolean; sources: string[]; batches: ImportBatch[] }) {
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
