'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Select } from '@/shared/ui/fields';
import { fileLimit } from '../model/limits';

type UploadTicket = { id: string; uploadUrl: string };

async function authorizeUpload(source: FormDataEntryValue | null, file: File): Promise<UploadTicket> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()));
  const checksum = Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('');
  const response = await fetch('/api/v1/imports/upload', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source, filename: file.name, checksum, bytes: file.size }),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || typeof result?.id !== 'string' || typeof result.uploadUrl !== 'string') {
    throw new Error(typeof result?.error === 'string' ? result.error : 'Unable to start the upload. Check import history before trying again.');
  }
  return result;
}

export function ImportUpload({ sources }: { sources:string[] }) {
  const router = useRouter();
  const [pending,setPending] = useState(false);
  const [error,setError] = useState('');
  const [batchId, setBatchId] = useState<string>();
  const uploading = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const attempt = useRef<{ file: File; source: FormDataEntryValue | null; ticket: UploadTicket } | null>(null);
  async function upload(event:React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (uploading.current) return;
    const form = new FormData(event.currentTarget);
    const file = input.current?.files?.[0];
    const source = form.get('source');
    if (!(file instanceof File) || !file.size || file.size > fileLimit) {
      setError('Choose a CSV or XLSX file of up to 20 MB.');
      return;
    }
    setError('');
    uploading.current = true;
    setPending(true);
    try {
      const resuming = attempt.current?.file === file && attempt.current.source === source;
      if (!attempt.current || !resuming) {
        attempt.current = null;
        setBatchId(undefined);
        attempt.current = { file, source, ticket: await authorizeUpload(source, file) };
      }
      const { ticket } = attempt.current;
      setBatchId(ticket.id);
      const chunkSize = 10 * 320 * 1024;
      let offset = 0;
      if (resuming) {
        const status = await fetch(ticket.uploadUrl,{credentials:'omit',cache:'no-store'});
        if (!status.ok) throw new Error('The upload session is no longer available. Check the batch or reselect the workbook.');
        const data = await status.json() as {nextExpectedRanges?: string[]};
        offset = Number(data.nextExpectedRanges?.[0]?.split('-')[0] ?? 0);
        if (!Number.isInteger(offset) || offset<0 || offset>file.size) throw new Error('SharePoint returned an invalid upload position.');
      }
      for (; offset < file.size; offset += chunkSize) {
        const end = Math.min(offset + chunkSize,file.size);
        const stored = await fetch(ticket.uploadUrl,{method:'PUT',credentials:'omit',
          headers:{'Content-Range':`bytes ${offset}-${end-1}/${file.size}`},body:file.slice(offset,end)});
        if (!stored.ok) throw new Error('SharePoint did not confirm the upload. Check the import batch or select the file again.');
      }
      router.push(`/imports/${ticket.id}`);
      router.refresh();
    } catch (exception) {
      setError(exception instanceof Error && exception.constructor === Error ? exception.message
        : 'The upload connection was interrupted. Check import history before trying again.');
    } finally {
      uploading.current = false;
      setPending(false);
    }
  }
  return <form onSubmit={upload}><div className="form-grid">
    <Select label="Source department" name="source" values={sources.map((source) =>
      ({ id:source,name:source==='accounting' ? 'Accounting' : 'Technical Support' }))} blank={false}/>
    <label className="field"><span>Workbook or CSV</span><input ref={input} name="file" type="file" accept=".csv,.xlsx" required onChange={()=>{attempt.current=null;}}/></label>
  </div><div className="form-footer">
    {error && <p role="alert" className="notice error">{error}</p>}
    {error && batchId && <a className="btn" href={`/imports/${batchId}`}>Open import batch</a>}
    <button className="btn btn-primary" disabled={pending}>{pending ? 'Uploading…' : 'Upload file'}</button>
  </div></form>;
}
