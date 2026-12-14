import Link from 'next/link';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { requireActor } from '@/modules/auth';
import { hasGrant, identity } from '@/modules/assets';
import { importDetail } from '@/modules/imports';
import { commonColumns, accountingColumns, technicalColumns } from '@/modules/workbook';
import { saveImport } from '@/app/import-actions';
import { DataGrid, Field, labelize, PageHead, Select, Status, TextArea } from '@/components/fields';
import { RefreshButton, SubmitForm } from '@/components/form';

export const metadata = { title:'Import preview' };
export default async function Import({ params,searchParams }: { params:Promise<{id:string}>;searchParams:Promise<{after?:string;issues?:string}> }) {
  const [{id},query,actor] = await Promise.all([params,searchParams,requireActor()]);
  if (!z.uuid().safeParse(id).success) notFound();
  const after = Number(query.after ?? 0);
  const offset = Number.isSafeInteger(after) && after>=0 ? after : 0;
  const issues = query.issues==='1';
  const [data,{grants}] = await Promise.all([importDetail(actor,id,offset,issues),identity(actor)]);
  if (!data) notFound();
  const {batch,rows} = data;
  const sourceOwner = hasGrant(grants,batch.source);
  const admin = hasGrant(grants,'admin');
  const rowsVisible = sourceOwner || (admin && (batch.source==='technical' || hasGrant(grants,'financial_read')));
  const processing = batch.state==='parsing' || batch.state==='queued';
  const fields = [...commonColumns,...(batch.source==='accounting' ? accountingColumns : technicalColumns)];
  const base = `/imports/${id}`;
  const suggestions = (field:string) => batch.mapping?.[field] ??
    batch.headers.find((column) => column.toLowerCase().replace(/[^a-z0-9]/g,'')===field.replaceAll('_','')) ?? '';
  return <>
    <PageHead title={batch.filename} description={batch.source==='accounting' ? 'Accounting source file' : 'Technical Support source file'}>
      <Status value={batch.state}/><Link className="btn" href="/imports">All imports</Link>
      {processing && <RefreshButton label="Refresh progress"/>}
      {rowsVisible && batch.failed+batch.open_issues>0 && <Link className="btn" href={`/api/v1/imports/${id}/failures`}>Download issue CSV</Link>}
    </PageHead>
    {batch.error && <p className="notice error" role="alert">{batch.error}</p>}
    {processing && <p className="notice" role="status">The background worker is processing this batch. Refresh to check progress.</p>}
    {batch.row_count>0 && <section className="card pad"><DataGrid entries={[
      ['Staged rows',batch.row_count],['Open issues',batch.open_issues],['Pending',batch.pending],['Committed',batch.applied],
      ['Failed',batch.failed],['Deferred',batch.deferred],['Skipped',batch.skipped],
    ]}/></section>}
    {!processing && (batch.state==='uploaded' || batch.state==='failed') && !batch.headers.length &&
      <section className="card pad section"><h2 className="mb-3">Read column headings</h2>
        <SubmitForm action={saveImport.bind(null,'inspect',id)} label="Scan file and read headings">
          {/\.xlsx$/i.test(batch.filename) && <Field label="Worksheet name (first sheet if blank)" name="sheet" defaultValue={batch.sheet ?? ''}/>}
        </SubmitForm>
      </section>}
    {!processing && batch.headers.length>0 && ['uploaded','review','failed'].includes(batch.state) && batch.applied===0 &&
      <details className="card pad section" open={batch.state==='uploaded'}><summary>Map columns</summary>
        <div className="mt-3"><SubmitForm action={saveImport.bind(null,'map',id)} label="Generate import preview"
          confirm={batch.row_count>0 ? 'Replace the previous preview and its uncommitted row decisions?' : undefined}>
          <input type="hidden" name="_source" value={batch.source}/><input type="hidden" name="sheet" value={batch.sheet ?? ''}/>
          <div className="form-grid">{fields.map((field) => <Select key={field} label={labelize(field)} name={`map_${field}`}
            values={batch.headers.map((head) => ({id:head,name:head}))} defaultValue={suggestions(field)} blank="Leave unmapped"/>)}</div>
        </SubmitForm></div>
      </details>}
    {batch.row_count>0 && !rowsVisible && <p className="muted mt-3">The Accounting team can review individual rows. Batch totals are visible to administrators.</p>}
    {batch.row_count>0 && rowsVisible && <section className="section"><div className="section-title"><h2>Import preview</h2>
      <Link href={issues ? base : `${base}?issues=1`}>{issues ? 'Show all rows' : 'Show open issues'}</Link></div>
      {rows.length ? <div className="card pad">{rows.slice(0,30).map((row) => <details key={row.id} className="py-3 border-b last:border-0">
        <summary>Row {row.row_number} · {String(row.normalized.code ?? row.normalized.name ?? 'Identifier missing')} · <Status value={row.classification}/>
          {' '}<span className="muted">{labelize(row.state==='pending' ? row.decision : row.state)}</span></summary>
        {row.note && <p className="notice mt-2">{row.note}</p>}
        <div className="grid-two mt-2"><div><h3>Original source</h3><pre>{JSON.stringify(row.raw,null,2)}</pre></div>
          <div><h3>Proposed values</h3><pre>{JSON.stringify(row.normalized,null,2)}</pre></div>
          {row.current && <div className="wide"><h3>Current values within your access</h3><pre>{JSON.stringify(row.current,null,2)}</pre></div>}</div>
        {row.candidates?.length ? <div className="mt-2"><h3>Serial number candidates</h3>{row.candidates.map((candidate) =>
          <p key={candidate.id}>{candidate.name} · {candidate.code ?? 'Code missing'} · <code>{candidate.id}</code></p>)}</div> : null}
        {['review','complete'].includes(batch.state) && row.state!=='applied' && <SubmitForm action={saveImport.bind(null,'resolve',id)}
          label="Save row decision">
          <input type="hidden" name="record_id" value={row.id}/>
          <div className="form-grid">
            <Select label="Decision" name="decision" values={[
              {id:'apply',name:'Apply values to selected asset'},{id:'create',name:'Create a separate asset'},
              {id:'defer',name:'Defer for follow-up'},{id:'skip',name:'Skip row'},
            ]} defaultValue={row.decision==='review' ? '' : row.decision} required/>
            <Field label="Target asset internal ID (for apply)" name="asset_id" defaultValue={row.asset_id ?? ''}/>
            <TextArea label="Reason for decision" name="reason" defaultValue={row.reason ?? ''} maxLength={2000} required/>
          </div></SubmitForm>}
      </details>)}</div> : <p className="card empty">There are no rows in this view.</p>}
      {rows.length>30 && <Link className="btn mt-3" href={`${base}?after=${rows[29].row_number}${issues ? '&issues=1' : ''}`}>Next rows</Link>}
    </section>}
    {((batch.state==='review' && sourceOwner) || (batch.state==='approved' && admin)) && <section className="card pad section">
      <h2>{batch.state==='review' ? 'Department sign-off' : 'Administrator confirmation'}</h2>
      <p className="muted mt-1">{batch.state==='review' ? 'Review proposed field changes and resolve or defer every issue before approval.'
        : 'Confirmation queues the approved changes for processing.'}</p>
      {(batch.state==='approved' || batch.open_issues===0) && <SubmitForm action={saveImport.bind(null,batch.state==='review' ? 'approve' : 'confirm',id)}
        label={batch.state==='review' ? 'Approve preview' : 'Confirm and apply'} confirm={batch.state==='review' ? 'Approve this exact preview revision?' : 'Apply this approved batch to the live asset registry?'}>
        <input type="hidden" name="revision" value={batch.revision}/>
      </SubmitForm>}
    </section>}
  </>;
}
