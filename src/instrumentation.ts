import type { Instrumentation } from 'next';

export const onRequestError: Instrumentation.onRequestError = (error, _request, context) => {
  const digest = error && typeof error === 'object' && 'digest' in error && typeof error.digest === 'string'
    ? error.digest : undefined;
  console.error('ITAMS request failed', { route: context.routePath, operation: context.routeType, digest });
};
