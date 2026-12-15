import { notFound } from 'next/navigation';
import { z } from 'zod';
import { requireActor } from '@/features/auth/controller/require-actor';
import { hasGrant } from '@/features/auth/model/grants';
import { identity } from '@/features/auth/model/access';
import { importDetail } from '@/features/imports/model/imports';
import { ImportDetailView } from '../view/detail-page-view';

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
  const rowsVisible = sourceOwner || (admin && (batch.source==='technical' || grants.some((grant)=>grant.role_id==='financial_read' && grant.department_id===null)));
  return <ImportDetailView id={id} batch={batch} rows={rows} issues={issues}
    sourceOwner={sourceOwner} admin={admin} rowsVisible={rowsVisible}/>;
}
