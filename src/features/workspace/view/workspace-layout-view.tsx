import { Shell } from '@/features/workspace/view/shell';
import type { Grant } from '@/features/auth/model/grants';

export function WorkspaceView({ children, name, email, grants }: {
  children: React.ReactNode; name: string; email: string; grants: Grant[];
}) {
  return <Shell name={name} email={email} grants={grants}>
    {children}
  </Shell>;
}
