'use client';

export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return <main className="content"><div className="card pad"><h1>Unable to load this page</h1>
    <p className="muted">Try again. Contact IT support if the problem persists.</p>
    <button className="btn" onClick={reset}>Try again</button></div></main>;
}
