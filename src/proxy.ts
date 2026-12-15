import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { dataProvider, sharePointConfigured } from './modules/data-provider';

export async function proxy(request: NextRequest) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  let response = NextResponse.next({ request });
  const route = request.nextUrl.pathname;
  const workspace = route === '/' || /^\/(assets|admin|imports|reports)(\/|$)/.test(route);
  if (dataProvider() === 'sharepoint') {
    if (workspace && !sharePointConfigured()) return NextResponse.redirect(new URL('/setup', request.url));
    if (/^\/(admin|imports|reports)(\/|$)/.test(route)) {
      return NextResponse.redirect(new URL('/assets', request.url));
    }
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  }
  if (workspace && (!url || !key || !process.env.DATABASE_URL)) {
    return NextResponse.redirect(new URL('/setup',request.url));
  }
  if (!url || !key) return response;
  const client = createServerClient(url, key, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (items) => {
        items.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        items.forEach(({ name, value, options }) => response.cookies.set(name, value, {
          ...options, httpOnly: true, sameSite: 'lax', secure: process.env.ITAMS_APP_ORIGIN?.startsWith('https:'),
        }));
      },
    },
  });
  await client.auth.getClaims();
  response.headers.set('Cache-Control', 'private, no-store');
  return response;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|api/internal).*)'],
};
