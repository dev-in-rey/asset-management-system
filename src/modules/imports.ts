import 'server-only';
import { createHash, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { type Actor, privilegedAuth } from './auth';
import { database, DomainError, workerDatabase } from './database';
import { accountingColumns, commonColumns, fileLimit, mapWorkbook, readWorkbook, technicalColumns, WorkbookError, type Source } from './workbook';

export const importBucket = 'itams-import-quarantine';
export type ImportBatch = {
  id: string; source: Source; filename: string; state: string; sheet: string | null;
  revision: number; error: string | null; created_at: string; object_key: string;
  headers: string[]; mapping: Record<string,string> | null; row_count: number; pending: number;
  applied: number; failed: number; deferred: number; skipped: number; open_issues: number;
};
export type ImportRow = {
  id: string; batch_id: string; row_number: number; raw: unknown; normalized: Record<string,unknown>;
  classification: string; decision: string; state: string; reason: string | null; note: string | null;
  asset_id: string | null; current: Record<string,unknown> | null; candidates: { id: string; name: string; code: string | null }[] | null;
};
type Job = {
  id: string; lease: string; stage:'parse' | 'apply'; batch_id:string; attempts:number;
  source: Source; filename: string; object_key:string; checksum:string; byte_size:number;
  sheet:string | null; mapping:Record<string,string> | null;
};

const uploadSchema = z.strictObject({
  source:z.enum(['accounting','technical']), filename:z.string().trim().max(200).regex(/^[^/\\]+\.(csv|xlsx)$/i),
  checksum:z.string().regex(/^[a-f0-9]{64}$/), bytes:z.number().int().min(1).max(fileLimit),
});

export async function importCommand(actor: Actor, action: string, payload: Record<string,unknown>) {
  return database(actor,async (sql) => {
    const [row] = await sql<{ result: { id:string; object_key?:string } }[]>`
      select itams.import_command(${action},${JSON.stringify(payload)}::jsonb) result`;
    return row.result;
  });
}

export async function prepareUpload(actor: Actor,input: unknown) {
  const validated = uploadSchema.parse(input);
  const batch = await importCommand(actor,'upload',validated);
  const {data,error} = await privilegedAuth().storage.from(importBucket).createSignedUploadUrl(batch.object_key!);
  if (error || !data) throw new DomainError('Unable to start a private upload. Contact IT support.',503);
  return { id:batch.id, uploadUrl:data.signedUrl, publishableKey:process.env.SUPABASE_PUBLISHABLE_KEY };
}

export async function listImports(actor: Actor, onlyIssues: boolean) {
  return database(actor,(sql) => sql<ImportBatch[]>`
    select b.*,counts.* from itams.import_batches b cross join lateral itams.import_counts(b.id) counts
    where not ${onlyIssues} or counts.open_issues>0
    order by b.created_at desc limit 100`);
}

export async function importDetail(actor: Actor,id: string,start: number,issuesOnly: boolean) {
  return database(actor,async (sql) => {
    const [batch] = await sql<ImportBatch[]>`
      select b.*,counts.* from itams.import_batches b cross join lateral itams.import_counts(b.id) counts
      where b.id=${id}`;
    if (!batch) return null;
    const rows = await sql<ImportRow[]>`
      select r.*,case when a.id is not null then jsonb_build_object('name',a.name,'code',c.display_code,
        'serial',a.serial,'department_id',a.department_id,'category_id',a.category_id,
        'domain',case when ${batch.source}='accounting' then to_jsonb(f) else to_jsonb(t) end) end current,
        (
          select jsonb_agg(to_jsonb(candidate)) from (
            select possible.id,possible.name,pc.display_code as code from itams.assets possible
            left join itams.asset_codes pc on pc.asset_id=possible.id and pc.is_current
            where possible.archived_at is null and r.normalized->>'serial' is not null
              and lower(possible.serial)=lower(r.normalized->>'serial') limit 10
          ) candidate
        ) candidates
      from itams.import_records r left join itams.assets a on a.id=r.asset_id
      left join itams.asset_codes c on c.asset_id=a.id and c.is_current
      left join itams.asset_financial_details f on f.asset_id=a.id
      left join itams.asset_technical_details t on t.asset_id=a.id
      where r.batch_id=${id} and r.row_number>${start}
        and (not ${issuesOnly} or (r.decision='review' and r.state in ('pending','failed')))
      order by r.row_number limit 31`;
    return {batch,rows};
  });
}

export function mapInput(source: Source, form: FormData) {
  const mapping: Record<string,string> = {};
  const fields = [...commonColumns,...(source === 'accounting' ? accountingColumns : technicalColumns)];
  for (const key of fields) {
    const value = form.get(`map_${key}`);
    if (typeof value === 'string' && value.trim()) mapping[key] = z.string().max(8000).parse(value);
  }
  if (!mapping.code && !mapping.serial) throw new DomainError('Map at least the asset code or serial number.');
  return mapping;
}

export function cronAuthorized(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const expected = Buffer.from(`Bearer ${secret}`);
  const supplied = Buffer.from(request.headers.get('authorization') ?? '');
  return expected.length === supplied.length && timingSafeEqual(expected,supplied);
}

async function scan(bytes: Buffer,checksum: string) {
  const endpoint = process.env.IMPORT_SCANNER_URL;
  const token = process.env.IMPORT_SCANNER_TOKEN;
  if (!endpoint || !token || new URL(endpoint).protocol !== 'https:') throw new WorkbookError('The secure file scanner is not configured.');
  const response = await fetch(endpoint,{ method:'POST', redirect:'error', signal:AbortSignal.timeout(45_000),
    headers:{ Authorization:`Bearer ${token}`,'Content-Type':'application/octet-stream','X-File-SHA256':checksum },
    body:Uint8Array.from(bytes) });
  if (!response.ok) throw new Error('File scan service unavailable');
  const result = z.object({status:z.enum(['clean','infected']),sha256:z.string()}).parse(await response.json());
  if (result.sha256 !== checksum || result.status !== 'clean') throw new WorkbookError('The scanner did not approve this file.');
}

async function processJob(job: Job) {
  const sql = workerDatabase();
  if (job.stage === 'apply') {
    const deadline = Date.now()+25_000;
    while (Date.now() < deadline) {
      const [step] = await sql<{ processed:number }[]>`select itams.apply_import(${job.id},${job.lease},25) processed`;
      if (!step.processed) return;
    }
    await sql`select itams.release_import(${job.id},${job.lease})`;
    return;
  }
  const {data,error} = await privilegedAuth().storage.from(importBucket).download(job.object_key);
  if (error || !data) throw new WorkbookError('The upload is missing. Upload the workbook again.');
  if (data.size !== job.byte_size || data.size > fileLimit) throw new WorkbookError('The uploaded file size differs from its registration.');
  const bytes = Buffer.from(await data.arrayBuffer());
  if (createHash('sha256').update(bytes).digest('hex') !== job.checksum) throw new WorkbookError('The file checksum differs from its registration.');
  await scan(bytes,job.checksum);
  const workbook = await readWorkbook(bytes,job.filename,job.sheet);
  if (!job.mapping) {
    await sql`select itams.save_import_headers(${job.id},${job.lease},${JSON.stringify(workbook.headers)}::jsonb)`;
    return;
  }
  const [references] = await sql<{ lookup: Parameters<typeof mapWorkbook>[3] }[]>`
    select itams.import_reference_data(${job.id},${job.lease}) lookup`;
  const rows = mapWorkbook(workbook,job.mapping,job.source,references.lookup);
  for (let start=0;start<rows.length;start+=100) {
    await sql`select itams.stage_import(${job.id},${job.lease},${JSON.stringify(rows.slice(start,start+100))}::jsonb)`;
  }
  await sql`select itams.finish_preview(${job.id},${job.lease})`;
}

export async function runImportWorker() {
  const sql = workerDatabase();
  const [row] = await sql<{ job:Job | null }[]>`select itams.claim_import() job`;
  const job = row.job;
  if (!job) return false;
  try { await processJob(job); }
  catch (error) {
    const actionable = error instanceof WorkbookError;
    if (!actionable) console.error('Import job failed', { jobId:job.id, stage:job.stage, type:error instanceof Error ? error.name : 'unknown' });
    const message = actionable ? error.message : 'Import processing failed. Retry or contact IT support.';
    await sql`select itams.release_import(${job.id},${job.lease},${message},${!actionable})`;
  }
  return true;
}
