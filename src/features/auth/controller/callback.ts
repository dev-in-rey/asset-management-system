import { NextRequest, NextResponse } from 'next/server';
import { appOrigin, configured } from '@/features/auth/model/session';
import { completeEntraSignIn } from '@/shared/server/sharepoint/entra';
import { publicError } from '@/shared/server/errors';

export async function GET(request: NextRequest) {
  const url = request.nextUrl;
  if (!configured()) return NextResponse.redirect(new URL('/login', appOrigin()));
  if (url.searchParams.get('error') === 'access_denied') {
    return NextResponse.redirect(new URL('/login?cancelled=1', appOrigin()));
  }
  try {
    await completeEntraSignIn(url.searchParams.get('code') ?? '', url.searchParams.get('state') ?? '');
    return NextResponse.redirect(new URL('/', appOrigin()));
  } catch (error) {
    publicError(error, 'complete Microsoft sign-in');
    return NextResponse.redirect(new URL('/login?invalid=1', appOrigin()));
  }
}
