'use client';

import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import type { ReactNode } from 'react';

export function SidebarLink({ href, children, current }: { href:string;children:ReactNode;current?:string }) {
  const pathname = usePathname();
  const query = useSearchParams();
  const currentRoute = current || (pathname === '/imports' && query.get('queue')==='1' ? '/imports?queue=1' : pathname);
  const active = currentRoute===href || (!current && href!=='/' && !href.includes('?') && pathname.startsWith(`${href}/`)
    && (href!=='/admin' || pathname!=='/admin/audit'));
  return <Link className="nav-item" href={href} aria-current={active ? 'page' : undefined}>{children}</Link>;
}
