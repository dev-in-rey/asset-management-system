import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { z } from 'zod';
import { fileLimit } from '../src/features/imports/model/limits.ts';
import { mapWorkbook, readWorkbook } from '../src/features/imports/model/workbook.ts';
import { normalizeCode, toMinorUnits } from '../src/shared/server/sharepoint/codec.ts';

const lookup = z.record(z.string(),z.uuid());
const config = z.strictObject({
  references:z.strictObject({departments:lookup,categories:lookup,suppliers:lookup,employees:lookup.optional(),locations:lookup.optional()}),
  sources:z.array(z.strictObject({source:z.enum(['accounting','technical']),file:z.string().min(1),
    sheet:z.string().optional(), mapping:z.record(z.string(),z.string())})).min(1),
});

const configPath = process.argv[2];
if (!configPath) throw new Error('Usage: npm run sharepoint:import-preview -- path/to/manifest.json');
const input = config.parse(JSON.parse(await readFile(configPath,'utf8')));
const parsed = await Promise.all(input.sources.map(async ({file,sheet,mapping,source}, index) => {
  if (!mapping.code && !mapping.serial) throw new Error(`Source ${index+1} must map an asset code or serial column.`);
  const path = resolve(dirname(configPath),file);
  const information = await stat(path);
  if (!information.isFile() || information.size>fileLimit) throw new Error(`Source ${index+1} exceeds the input limit or is not a file.`);
  const bytes = await readFile(path);
  const workbook = await readWorkbook(bytes,file,sheet);
  return {index:index+1,source,digest:createHash('sha256').update(bytes).digest('hex'),
    rows:mapWorkbook(workbook,mapping,source,input.references)};
}));

type Row = (typeof parsed)[number]['rows'][number];
type Candidate = {index:number;source:'accounting'|'technical';row:Row};
const byCode = new Map<string, Candidate[]>();
const serialCodes = new Map<string, Set<string>>();
const records = parsed.flatMap(({index,source,rows}) => rows.map((row) => ({index,source,row})));
for (const candidate of records) {
  const {code,serial} = candidate.row.normalized;
  if (candidate.row.error) continue;
  if (typeof code === 'string') {
    const normalized = normalizeCode(code);
    const existing = byCode.get(normalized) ?? [];
    existing.push(candidate);
    byCode.set(normalized,existing);
    if (typeof serial === 'string') {
      const key = normalizeCode(serial);
      const aliases = serialCodes.get(key) ?? new Set<string>();
      aliases.add(normalized);
      serialCodes.set(key,aliases);
    }
  }
}

function classify(candidate: Candidate) {
  const {row,source} = candidate;
  if (row.error) return 'invalid';
  const {code,serial} = row.normalized;
  if (typeof code !== 'string') return 'missing_identifier';
  const peers = byCode.get(normalizeCode(code)) ?? [];
  if (peers.filter((peer) => peer.source === source).length>1) return 'duplicate';
  if (typeof serial === 'string' && (serialCodes.get(normalizeCode(serial))?.size ?? 0)>1) return 'conflict';
  const other = peers.find((peer) => peer.source !== source);
  if (!other) return source === 'accounting' ? 'accounting_only' : 'technical_only';
  const differs = ['name','serial','brand','model','category_id','department_id'].some((key) => {
    const left = row.normalized[key];
    const right = other.row.normalized[key];
    return typeof left === 'string' && typeof right === 'string' && normalizeCode(left)!==normalizeCode(right);
  });
  return differs ? 'conflict' : 'matched';
}

const counts: Record<string,number> = {};
const issues: {source:number;row:number;classification:string}[] = [];
const currencies = new Map<string,bigint>();
for (const candidate of records) {
  const classification = classify(candidate);
  counts[classification] = (counts[classification] ?? 0)+1;
  if (['invalid','conflict','duplicate','missing_identifier'].includes(classification)) {
    issues.push({source:candidate.index,row:candidate.row.row_number,classification});
    continue;
  }
  const domain = z.object({purchase_price:z.string(),currency:z.string()}).safeParse(candidate.row.normalized.domain);
  if (candidate.source === 'accounting' && domain.success) {
    const code = domain.data.currency;
    const minor = BigInt(toMinorUnits(domain.data.purchase_price) ?? '0');
    currencies.set(code,(currencies.get(code) ?? 0n)+minor);
  }
}
process.stdout.write(JSON.stringify({dryRun:true,
  sources:parsed.map(({index,source,digest,rows}) => ({index,source,digest,rows:rows.length})),counts,issues,
  eligiblePurchaseCostMinor:Object.fromEntries([...currencies].map(([code,amount]) => [code,amount.toString()])),
},null,2) + '\n');
