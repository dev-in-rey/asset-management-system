import { z } from 'zod';
import { verifiedActor } from '@/modules/auth';
import { assetDetail } from '@/modules/assets';
import { publicError } from '@/modules/database';

export async function GET(_request: Request,{ params }: { params: Promise<{ id: string }> }) {
  const headers = { 'Cache-Control':'private, no-store' };
  const actor = await verifiedActor();
  if (!actor) return Response.json({ error:'Authentication with MFA is required.' },{ status:401,headers });
  const {id} = await params;
  if (!z.uuid().safeParse(id).success) return Response.json({ error:'Asset unavailable.' },{ status:404,headers });
  try {
    const data = await assetDetail(actor,id);
    return data ? Response.json({ data },{ headers }) : Response.json({ error:'Asset unavailable.' },{ status:404,headers });
  } catch (error) {
    const result = publicError(error);
    return Response.json({ error:result.message },{ status:result.status,headers });
  }
}
