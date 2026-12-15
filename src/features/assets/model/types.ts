import type { z } from 'zod';
import type { listFilters } from './validation';

export type Option = { id: string; code: string; name: string; active: boolean; department_id?: string;
  kind?: string; parent_id?: string; spec_fields?: Record<string, unknown> };
export type AssetRow = {
  id: string; name: string; code: string | null; serial: string | null; category: string; department: string;
  lifecycle: string; location: string | null; employee: string | null; operational_status: string | null;
  incomplete: boolean; maintenance: boolean; archived_at: string | null;
};
export type Filters = z.infer<typeof listFilters>;

type DetailFields = Record<string, string | number | boolean | null>;
export type DetailAsset = DetailFields & {
  id: string; name: string; version: number; department_id: string; category_id: string; lifecycle: string;
  archived_at: string | null; code: string | null; department: string; category: string; canonical_id: string | null;
};
export type DomainRecord = { version: number } & Record<string, unknown>;
export type HistoryRecord = DetailFields & { id: string };
export type AuditRecord = {
  id: string; action: string; domain: string; occurred_at: string; actor_roles: string[];
  actor_name: string | null; actor_id: string | null; request_id: string | null; target_id: string | null;
  previous: unknown; updated: unknown;
};
