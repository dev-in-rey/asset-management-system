import { z } from 'zod';
import { verifiedActor } from '@/features/auth/model/session';
import { assetDetail } from '@/features/assets/model/assets';
import { publicError } from '@/shared/server/errors';

export async function GET(_request: Request,{ params }: { params: Promise<{ id: string }> }) {
  const headers = { 'Cache-Control':'private, no-store' };
  try {
    const actor = await verifiedActor();
    if (!actor) return Response.json({ error:'Authentication with MFA is required.' },{ status:401,headers });
    const {id} = await params;
    if (!z.uuid().safeParse(id).success) return Response.json({ error:'Asset unavailable.' },{ status:404,headers });
    const data = await assetDetail(actor,id);
    return data ? Response.json({ data },{ headers }) : Response.json({ error:'Asset unavailable.' },{ status:404,headers });
  } catch (error) {
    const result = publicError(error, 'get asset');
    return Response.json({ error:result.message },{ status:result.status,headers });
  }
}
