import { z } from 'zod';
import { appOrigin, verifiedActor } from '@/modules/auth';
import { assets, parseFilters, runCommand } from '@/modules/assets';
import { publicError } from '@/modules/database';
import { isAssetCommand } from '@/modules/validation';

const headers = { 'Cache-Control':'private, no-store' };
export async function GET(request: Request) {
  const actor = await verifiedActor();
  if (!actor) return Response.json({ error:'Authentication with MFA is required.' },{ status:401,headers });
  try {
    const filters = parseFilters(Object.fromEntries(new URL(request.url).searchParams));
    const rows = await assets(actor,filters);
    return Response.json({ data: rows.slice(0,25), nextCursor: rows.length > 25 ? rows[24].id : null },{ headers });
  } catch (error) {
    if (error instanceof z.ZodError) return Response.json({ error:'Invalid asset filters.' },{ status:400,headers });
    const result = publicError(error);
    return Response.json({ error:result.message },{ status:result.status,headers });
  }
}

export async function POST(request: Request) {
  if (request.headers.get('origin') !== appOrigin()) return Response.json({ error:'Invalid request origin.' },{ status:403,headers });
  const actor = await verifiedActor();
  if (!actor) return Response.json({ error:'Authentication with MFA is required.' },{ status:401,headers });
  try {
    const input = z.strictObject({ action:z.string(),data:z.record(z.string(),z.unknown()) }).parse(await request.json());
    if (!isAssetCommand(input.action)) return Response.json({ error:'Unknown asset command.' },{ status:400,headers });
    const key = request.headers.get('idempotency-key') ?? undefined;
    if (['register','move','dispose','post_disposal'].includes(input.action) && !key) {
      return Response.json({ error:'An Idempotency-Key header is required.' },{ status:400,headers });
    }
    const data = await runCommand(actor,input.action,input.data,key);
    return Response.json({ data },{ status:input.action === 'register' ? 201 : 200,headers });
  } catch (error) {
    if (error instanceof z.ZodError || error instanceof SyntaxError) {
      return Response.json({ error:'Invalid command or idempotency key.' },{ status:400,headers });
    }
    const result = publicError(error);
    return Response.json({ error:result.message },{ status:result.status,headers });
  }
}
