import { Suspense, type ReactNode } from 'react';
import Link from 'next/link';
import { Box, ClipboardList, FileChartColumn, LayoutDashboard, ListChecks, LogOut, PackageOpen, Settings, Upload } from 'lucide-react';
import { signOut } from '@/features/auth/controller/actions';
import { hasGrant } from '@/features/auth/model/grants';
import type { Grant } from '@/features/auth/model/grants';
import { SidebarLink } from './sidebar-link';

export function Shell({ children, name, email, grants = [], preview = false, current = '', registryOnly = false }: {
  children: ReactNode; name: string; email?: string; grants?: Grant[]; preview?: boolean; current?: string; registryOnly?: boolean;
}) {
  const imports = ['admin','accounting','technical'].some((role) => hasGrant(grants, role));
  const admin = hasGrant(grants, 'admin');
  const mainLinks = preview ? [
    [LayoutDashboard, '/setup', 'Dashboard'], [Box, '/setup/registry', 'Asset registry'],
  ] as const : registryOnly ? [[Box, '/assets', 'Asset registry']] as const : [
    [LayoutDashboard, '/', 'Dashboard'], [Box, '/assets', 'Asset registry'],
    [FileChartColumn, '/reports', 'Reports'],
  ] as const;
  const workflowLinks = [[Upload, '/imports', 'Imports'], [ListChecks, '/imports?queue=1', 'Reconciliation']] as const;
  const adminLinks = [[Settings, '/admin', 'Administration'], [ClipboardList, '/admin/audit', 'Audit log']] as const;
  const sharePointLinks = [[Settings, '/sharepoint/connect', 'SharePoint connection']] as const;
  const group = (label: string, links: typeof mainLinks | typeof workflowLinks | typeof adminLinks | typeof sharePointLinks | readonly (typeof adminLinks[number] | typeof sharePointLinks[number])[]) =>
    <div className="nav-group"><span className="nav-label">{label}</span>
      {links.map(([Icon, href, title]) => <Suspense key={href} fallback={<Link className="nav-item" href={href}>{title}</Link>}>
        <SidebarLink href={href} current={current}><Icon size={17} aria-hidden/>{title}</SidebarLink>
      </Suspense>)}
    </div>;
  const navigation = <div className="side-content">{group('Workspace', mainLinks)}
    {imports && !registryOnly && group('Data management', workflowLinks)}
    {admin && group('System', registryOnly ? sharePointLinks : [...adminLinks,...sharePointLinks])}</div>;
  return <div className="shell">
    <a href="#main-content" className="skip">Skip to content</a>
    <aside className="sidebar"><Link href={preview ? '/setup' : '/'} className="brand">
      <span className="brand-icon"><PackageOpen size={23} aria-hidden/></span>
      <span><b>ITAMS</b><small>IT asset management</small></span></Link>
      <nav className="desktop-nav" aria-label="Main navigation">{navigation}</nav>
      <details className="mobile-nav"><summary>Navigation</summary><nav aria-label="Mobile navigation">{navigation}</nav></details>
      <div className="sidebar-footer"><div><strong>{name}</strong>{email && <small>{email}</small>}</div>
        {!preview && <form action={signOut}><button><LogOut size={16} aria-hidden/>Sign out</button></form>}</div>
    </aside>
    <div className="workspace"><header className="topbar"><strong>Asset Management</strong>
      {preview ? <span className="tag tag-amber">Sample data</span> : <span className="tag tag-green">Internal workspace</span>}</header>
      <main className="content" id="main-content">{children}</main></div>
  </div>;
}
