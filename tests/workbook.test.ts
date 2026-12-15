import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { readWorkbook, mapWorkbook } from '../src/features/imports/model/workbook.ts';

test('CSV mappings preserve leading zeros, source values, and blank-field semantics', async () => {
  const workbook = await readWorkbook(Buffer.from('Asset Code,Price,Invoice\r\n0004,120.50,\r\n0005,broken,INV\r\n'), 'source.csv');
  const rows = mapWorkbook(workbook, { code: 'Asset Code', purchase_price: 'Price', invoice: 'Invoice' },
    'accounting', { departments: {}, categories: {}, suppliers: {} });
  assert.equal(rows[0].normalized.code, '0004');
  assert.equal(rows[0].raw.Invoice, '');
  assert.deepEqual(rows[0].normalized.domain, { purchase_price: '120.50' });
  assert.match(rows[0].error ?? '', /currency/);
  assert.match(rows[1].error ?? '', /purchase_price/);
});

test('XLSX keeps formatted identifiers and flags formulas in mapped cells', async () => {
  const fixture = await readFile(new URL('./fixtures/inventory.xlsx',import.meta.url));
  const workbook = await readWorkbook(fixture,'source.xlsx','Assets');
  const rows = mapWorkbook(workbook, { code: 'Code', purchase_price: 'Price', acquisition_date:'Acquired' }, 'accounting',
    { departments: {}, categories: {}, suppliers: {} });
  assert.equal(rows[0].normalized.code, '00042');
  assert.deepEqual(rows[0].normalized.domain,{acquisition_date:'2026-02-03'});
  assert.match(rows[0].error ?? '', /formulas/);
});
