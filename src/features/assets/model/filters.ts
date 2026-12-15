import { listFilters } from './validation.ts';
import type { Filters } from './types';

type SearchParams = Record<string, string | string[] | undefined>;

export function parseFilters(search: SearchParams) {
  const filters = listFilters.parse(Object.fromEntries(Object.entries(search).filter(([, value]) => typeof value === 'string' && value)));
  return filters;
}

export function listReferenceFilters(params: SearchParams): { filters: Filters; error?: string } {
  try {
    const filters = parseFilters(params);
    if (filters.acquiredFrom && filters.acquiredTo && filters.acquiredFrom > filters.acquiredTo) {
      return { filters: {}, error: 'The acquisition start date must be on or before the end date.' };
    }
    return { filters };
  } catch {
    return { filters: {}, error: 'The selected filters are invalid. Choose new filter values.' };
  }
}
