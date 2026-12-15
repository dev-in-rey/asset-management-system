import 'server-only';
import { GraphError } from './sharepoint/graph';

export class DomainError extends Error {
  constructor(message: string, public status = 422) { super(message); }
}

export function publicError(error: unknown, operation: string) {
  if (error instanceof DomainError) return { message: error.message, status: error.status };
  if (error instanceof GraphError) {
    if (error.status === 412) return { message: 'This record changed. Reload and try again.', status: 409 };
    console.error('SharePoint request failed', { operation, status: error.status, requestId: error.requestId });
    if ([429, 503].includes(error.status)) return { message: 'SharePoint is temporarily busy. Try again shortly.', status: 503 };
    return { message: 'SharePoint could not complete the request. Contact IT support if it persists.', status: 503 };
  }
  console.error('Unexpected ITAMS request error', { operation, type: error instanceof Error ? error.name : typeof error });
  return { message: 'The request could not be completed. Try again or contact IT support.', status: 500 };
}
