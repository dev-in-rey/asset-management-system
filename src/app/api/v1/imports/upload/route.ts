import { z } from 'zod';
import { appOrigin, verifiedActor } from '@/modules/auth';
import { prepareUpload } from '@/modules/imports';
import { publicError } from '@/modules/database';

export async function POST(request: Request) {
  const headers = { 'Cache-Control':'private, no-store' };
  if (request.headers.get('origin') !== appOrigin()) return Response.json({ error:'Invalid request origin.' },{ status:403,headers });
  const actor = await verifiedActor();
  if (!actor) return Response.json({ error:'Authentication with MFA is required.' },{ status:401,headers });
  try {
    return Response.json(await prepareUpload(actor,await request.json()),{ status:201,headers });
  } catch (error) {
    if (error instanceof z.ZodError || error instanceof SyntaxError) {
      return Response.json({ error:'Choose an Excel or CSV file of up to 20 MB.' },{ status:400,headers });
    }
    const result = publicError(error);
    return Response.json({ error:result.message },{ status:result.status,headers });
  }
}
