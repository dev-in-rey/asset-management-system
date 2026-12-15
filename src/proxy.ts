import { NextResponse, type NextRequest } from 'next/server';
import { entraConfigured, sampleWorkspace } from '@/shared/server/data-provider';

export function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  const workspace = path === '/' || /^\/(assets|admin|imports|reports)(\/|$)/.test(path);
  if (workspace && !entraConfigured()) {
    return NextResponse.redirect(new URL(sampleWorkspace() ? '/setup' : '/login',request.url));
  }
  const response = NextResponse.next();
  response.headers.set('Cache-Control','private, no-store');
  return response;
}

export const config = { matcher: ['/((?!_next/static|_next/image|favicon.ico|api/internal).*)'] };
