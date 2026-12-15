import { NextRequest, NextResponse } from 'next/server';
import { appOrigin, authClient, configured } from '@/modules/auth';
import { dataProvider } from '@/modules/data-provider';
import { completeEntraSignIn } from '@/modules/sharepoint/entra';

export async function GET(request: NextRequest) {
  if (!configured()) return NextResponse.redirect(new URL('/setup', appOrigin()));
  const url = request.nextUrl;
  if (dataProvider() === 'sharepoint') {
    try {
      await completeEntraSignIn(url.searchParams.get('code') ?? '', url.searchParams.get('state') ?? '');
      return NextResponse.redirect(new URL('/assets', appOrigin()));
    } catch {
      return NextResponse.redirect(new URL('/login?invalid=1', appOrigin()));
    }
  }
  const client = await authClient();
  const token_hash = url.searchParams.get('token_hash');
  const type = url.searchParams.get('type');
  if (token_hash && (type === 'invite' || type === 'recovery')) {
    const result = await client.auth.verifyOtp({ token_hash, type });
    if (!result.error) return NextResponse.redirect(new URL('/password', appOrigin()));
  }
  const code = url.searchParams.get('code');
  if (code) {
    const result = await client.auth.exchangeCodeForSession(code);
    if (!result.error) return NextResponse.redirect(new URL('/password', appOrigin()));
  }
  return NextResponse.redirect(new URL('/login?invalid=1', appOrigin()));
}
