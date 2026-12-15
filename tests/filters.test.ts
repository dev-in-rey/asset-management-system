import assert from 'node:assert/strict';
import { test } from 'node:test';
import { listReferenceFilters, parseFilters } from '../src/features/assets/model/filters.ts';

test('registry filters accept an opaque SharePoint continuation', () => {
  assert.equal(parseFilters({ cursor: 'opaque-continuation' }).cursor, 'opaque-continuation');
});

test('registry filters return a correction message for a reversed acquisition date range', () => {
  const result = listReferenceFilters({ acquiredFrom: '2026-03-01', acquiredTo: '2026-02-01' });
  assert.deepEqual(result.filters, {});
  assert.match(result.error ?? '', /start date must be on or before/);
});
