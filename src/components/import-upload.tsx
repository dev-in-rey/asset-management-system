'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Field, Select } from './fields';

export function ImportUpload({ sources }: { sources:string[] }) {
  const router = useRouter();
  const [pending,setPending] = useState(false);
  const [error,setError] = useState('');
  async function upload(event:React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const file = form.get('file');
    if (!(file instanceof File) || !file.size || file.size>20*1024*1024) {
      setError('Choose a CSV or XLSX file of up to 20 MB.');
      return;
    }
    setError('');
    setPending(true);
    try {
      const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer()));
      const checksum = Array.from(bytes,(value) => value.toString(16).padStart(2,'0')).join('');
      const response = await fetch('/api/v1/imports/upload',{ method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({ source:form.get('source'),filename:file.name,checksum,bytes:file.size }) });
      const registration = await response.json();
      if (!response.ok) throw new Error(registration.error ?? 'Upload authorization failed.');
      const body = new FormData();
      body.append('cacheControl','0');
      body.append('',file);
      const stored = await fetch(registration.uploadUrl,{ method:'PUT',
        headers:{ apikey:registration.publishableKey,'x-upsert':'false' },body });
      if (!stored.ok) throw new Error('Private upload failed. Check the Storage configuration and try again.');
      router.push(`/imports/${registration.id}`);
      router.refresh();
    } catch (exception) {
      setError(exception instanceof Error ? exception.message : 'The file could not be uploaded.');
    } finally {
      setPending(false);
    }
  }
  return <form onSubmit={upload}><div className="form-grid">
    <Select label="Source department" name="source" values={sources.map((source) =>
      ({ id:source,name:source==='accounting' ? 'Accounting' : 'Technical Support' }))} blank={false}/>
    <Field label="Workbook or CSV" name="file" type="file" accept=".csv,.xlsx" required/>
  </div><div className="form-footer">
    {error && <p role="alert" className="notice error">{error}</p>}
    <button className="btn btn-primary" disabled={pending}>{pending ? 'Uploading…' : 'Upload file'}</button>
  </div></form>;
}
