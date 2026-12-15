'use client';

import { startTransition } from 'react';

export function ErrorFallback({ retry }: { retry: () => void }) {
  return <section className="card pad">
    <div role="alert"><h1>Unable to load this page</h1>
      <p className="muted">Try again. Contact IT support if the problem persists.</p>
    </div>
    <button className="btn" type="button" onClick={() => startTransition(retry)}>Try again</button>
  </section>;
}
