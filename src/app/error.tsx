'use client';

import { ErrorFallback } from '@/shared/ui/error-fallback';

export default function AppError({ retry }: { retry: () => void }) {
  return <main className="content"><ErrorFallback retry={retry}/></main>;
}
