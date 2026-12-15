import { createHash } from 'node:crypto';
import { parse } from 'csv-parse/sync';
import { z } from 'zod';
import { fileLimit } from './limits.ts';
import { balanceFields, financialFields, technicalFields } from '../../assets/model/validation.ts';
import { cellLimit, columnLimit, readXlsx, rowLimit, WorkbookError, type WorkbookCell as Cell, type WorkbookRow } from './xlsx.ts';

export { WorkbookError } from './xlsx.ts';

export const commonColumns = ['code', 'name', 'serial', 'brand', 'model', 'description', 'department_code', 'category_code'] as const;
export const accountingColumns = [...Object.keys(financialFields).filter((key) => key !== 'supplier_id'),
  'supplier_code', 'balance_date', 'annual_depreciation', 'accumulated_depreciation', 'net_book_value'];
export const technicalColumns = [...Object.keys(technicalFields).filter((key) => key !== 'specifications'), 'employee_code','location_code'];
export type Source = 'accounting' | 'technical';
type Workbook = { headers: string[]; records: WorkbookRow[] };
type Lookup = Record<'departments' | 'categories' | 'suppliers', Record<string, string>> &
  Partial<Record<'employees' | 'locations', Record<string,string>>>;
type StageRow = { row_number: number; raw: Record<string, Cell>; normalized: Record<string, unknown>; fingerprint: string; error?: string };

function text(value: Cell | undefined) {
  return typeof value === 'string' ? value.trim().normalize('NFC') : '';
}

function prepare(rows: WorkbookRow[]): Workbook {
  const header = rows.shift();
  if (!header || header.row_number !== 1) throw new WorkbookError('Row 1 must contain the column headings.');
  while (header.values.length && !text(header.values.at(-1))) header.values.pop();
  const headers = header.values.map(text);
  if (!headers.length || headers.some((value) => !value) || new Set(headers).size !== headers.length) {
    throw new WorkbookError('Column headings must be present and unique.');
  }
  const records = rows.filter((row) => row.values.some((value) => typeof value !== 'string' || value.trim()));
  if (!records.length) throw new WorkbookError('The file has no data rows.');
  if (records.length > rowLimit) throw new WorkbookError('The file exceeds the 25,000-row limit.');
  if (records.some((row) => row.values.slice(headers.length).some((value) => typeof value !== 'string' || value.trim()))) {
    throw new WorkbookError('Some data columns are missing headings.');
  }
  return { headers, records };
}

export async function readWorkbook(bytes: Buffer, filename: string, sheet?: string | null) {
  if (bytes.length < 1 || bytes.length > fileLimit) throw new WorkbookError('File size must be between 1 byte and 20 MB.');
  if (/\.csv$/i.test(filename)) {
    let content: string;
    try { content = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
    catch { throw new WorkbookError('Save the CSV as UTF-8 before uploading.'); }
    if (content.includes('\u0000')) throw new WorkbookError('The file is not a UTF-8 CSV.');
    try {
      const records = parse(content, { bom: true, relax_column_count: true, max_record_size: 200_000, to: rowLimit + 2 }) as string[][];
      if (records.some((row) => row.length > columnLimit || row.some((value) => value.length > cellLimit))) {
        throw new WorkbookError('The CSV exceeds column or cell limits.');
      }
      return prepare(records.map((values, index) => ({ row_number: index + 1, values })));
    } catch (error) {
      if (error instanceof WorkbookError) throw error;
      throw new WorkbookError('The CSV could not be parsed. Check delimiters, quoting, and row size.');
    }
  }
  if (!/\.xlsx$/i.test(filename)) throw new WorkbookError('Upload a CSV or XLSX file.');
  return prepare(await readXlsx(bytes,sheet));
}

export function mapWorkbook(workbook: Workbook, mapping: Record<string, string>, source: Source, lookup: Lookup) {
  const supported = new Set<string>([...commonColumns, ...(source === 'accounting' ? accountingColumns : technicalColumns)]);
  const matched = Object.entries(mapping).map(([key, heading]) => ({ key, index: workbook.headers.indexOf(heading) }));
  if (matched.some(({ key, index }) => !supported.has(key) || index < 0)) {
    throw new WorkbookError('The mapping references an unsupported field or a missing column heading.');
  }
  return workbook.records.map(({ values, row_number }): StageRow => {
    const raw = Object.fromEntries(workbook.headers.map((heading, index) => [heading, values[index] ?? '']));
    const normalized: Record<string, unknown> = {};
    const fieldValues: Record<string, string> = {};
    const issues: string[] = [];
    for (const { key, index } of matched) {
      const value = values[index];
      if (typeof value === 'object') issues.push(`${key}: ${value.problem}`);
      const cleaned = text(value);
      if (cleaned) fieldValues[key] = cleaned;
    }
    for (const field of ['code', 'name', 'serial', 'brand', 'model', 'description']) {
      if (fieldValues[field]) normalized[field] = fieldValues[field];
    }
    for (const [field, map, target] of [
      ['department_code', 'departments', 'department_id'], ['category_code', 'categories', 'category_id'],
      ['supplier_code', 'suppliers', 'supplier_id'],
    ] as const) {
      if (!fieldValues[field]) continue;
      const id = Object.hasOwn(lookup[map], fieldValues[field].toUpperCase()) && lookup[map][fieldValues[field].toUpperCase()];
      if (!id) issues.push(`Unknown ${field.replaceAll('_', ' ')}`);
      else if (target === 'supplier_id') fieldValues[target] = id;
      else normalized[target] = id;
    }
    if (fieldValues.currency) fieldValues.currency = fieldValues.currency.toUpperCase();
    const domainFields = source === 'accounting' ? financialFields : technicalFields;
    const result = z.object(domainFields).partial().safeParse(fieldValues);
    if (!result.success) issues.push(...result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`));
    normalized.domain = result.success ? result.data : {};
    const hasBalance = ['annual_depreciation', 'accumulated_depreciation', 'net_book_value'].some((key) => fieldValues[key]);
    if (source === 'accounting' && hasBalance) {
      const balance = z.object(balanceFields).safeParse({ ...fieldValues, as_of: fieldValues.balance_date });
      if (balance.success) normalized.balance = balance.data;
      else issues.push('Opening balances require a valid date, currency, and amount.');
    }
    if (source === 'accounting' && (fieldValues.purchase_price || fieldValues.salvage_value) && !fieldValues.currency) {
      issues.push('Purchase price and salvage value require a currency.');
    }
    if (source === 'technical' && (fieldValues.location_code || fieldValues.employee_code)) {
      const location = fieldValues.location_code && lookup.locations?.[fieldValues.location_code.toUpperCase()];
      const employee = fieldValues.employee_code && lookup.employees?.[fieldValues.employee_code.toUpperCase()];
      if (!location || (fieldValues.employee_code && !employee)) issues.push('Placements require a recognized location and employee codes.');
      else normalized.placement = { location_id:location,employee_id:employee || null };
    }
    const fingerprint = createHash('sha256')
      .update(JSON.stringify(Object.entries(fieldValues).sort(([a], [b]) => a.localeCompare(b)))).digest('hex');
    return { row_number, raw, normalized, fingerprint, error: issues.join(' · ') || undefined };
  });
}
