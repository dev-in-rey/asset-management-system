'use client';

import { ErrorFallback } from '@/shared/ui/error-fallback';
import './styles.css';

export default function GlobalError({ retry }: { retry: () => void }) {
  return <html lang="en"><body><main className="content"><ErrorFallback retry={retry}/></main></body></html>;
}
