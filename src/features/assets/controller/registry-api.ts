import { z } from 'zod';
import { appOrigin, verifiedActor } from '@/features/auth/model/session';
import { assetPage, runCommand } from '@/features/assets/model/assets';
import { parseFilters } from '@/features/assets/model/filters';
import { publicError } from '@/shared/server/errors';
import { isAssetCommand } from '@/features/assets/model/validation';

const headers = { 'Cache-Control':'private, no-store' };
export async function GET(request: Request) {
  try {
    const actor = await verifiedActor();
    if (!actor) return Response.json({ error:'Authentication with MFA is required.' },{ status:401,headers });
    const filters = parseFilters(Object.fromEntries(new URL(request.url).searchParams));
    const page = await assetPage(actor,filters);
    return Response.json({ data: page.rows, nextCursor: page.nextCursor },{ headers });
  } catch (error) {
    if (error instanceof z.ZodError) return Response.json({ error:'Invalid asset filters.' },{ status:400,headers });
    const result = publicError(error, 'list assets');
    return Response.json({ error:result.message },{ status:result.status,headers });
  }
}

export async function POST(request: Request) {
  if (request.headers.get('origin') !== appOrigin()) return Response.json({ error:'Invalid request origin.' },{ status:403,headers });
  try {
    const actor = await verifiedActor();
    if (!actor) return Response.json({ error:'Authentication with MFA is required.' },{ status:401,headers });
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
    const result = publicError(error, 'run asset command');
    return Response.json({ error:result.message },{ status:result.status,headers });
  }
}
