import 'server-only';
import { createHash } from 'node:crypto';
import { DomainError } from '@/shared/server/errors';
import { sharePointList } from './client';
import { GraphError } from './graph';

const libraries = {accounting:'ITAMSFinanceDocuments',technical:'ITAMSCoreDocuments'} as const;
type Source = keyof typeof libraries;

export function beginSourceUpload(source: Source, filename: string) {
  const {graph,id} = sharePointList(libraries[source]);
  return graph.uploadSession(id,filename);
}

export async function readSource(source: Source, filename: string, byteSize: number) {
  const {graph,id} = sharePointList(libraries[source]);
  const bytes = await graph.downloadFile(id,filename,byteSize);
  if (!bytes) throw new DomainError('The upload is missing. Upload the workbook again.');
  return bytes;
}

export async function markSourceClean(source: Source, name: string, fields: {id:string;filename:string;checksum:string}) {
  const {graph,id} = sharePointList(libraries[source]);
  await graph.updateFileMetadata(id,name,{DocumentGuid:fields.id,BatchGuid:fields.id,Kind:'source',ScanState:'clean',
    Digest:fields.checksum,OriginalFilename:fields.filename});
}

const rowDocumentLimit = 2 * 1024 * 1024;

export async function storeImportPayload(source: Source, rowId: string, batchId: string, raw: string) {
  const {graph,id} = sharePointList(libraries[source]);
  const filename = rowId+'.json';
  const bytes = Buffer.from(raw);
  if (bytes.length>rowDocumentLimit) throw new DomainError('One workbook row exceeds the SharePoint payload limit.');
  const digest = (content:Buffer) => createHash('sha256').update(content).digest('hex');
  const checksum = digest(bytes);
  try { await graph.putFile(id,filename,bytes); }
  catch (error) {
    if (!(error instanceof GraphError && [409,412].includes(error.status))) throw error;
    const existing = await graph.downloadFile(id,filename,rowDocumentLimit);
    if (!existing || digest(existing)!==checksum) throw new DomainError('An import row payload changed during preview.',409);
  }
  await graph.updateFileMetadata(id,filename,{DocumentGuid:rowId,BatchGuid:batchId,Kind:'payload',ScanState:'clean',Digest:checksum});
  return filename;
}

export async function readImportPayload(source: Source, filename: string): Promise<unknown> {
  const {graph,id} = sharePointList(libraries[source]);
  const bytes = await graph.downloadFile(id,filename,rowDocumentLimit);
  if (!bytes) throw new DomainError('This import row payload is temporarily unavailable.',503);
  return JSON.parse(bytes.toString('utf8'));
}
