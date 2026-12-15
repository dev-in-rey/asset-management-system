import { z } from 'zod';

const uuid = z.uuid();
const text = z.string().trim().min(1).max(250);
const note = z.string().trim().min(1).max(4000);
const date = z.iso.date();
const amount = z.string().regex(/^\d{1,16}(\.\d{1,2})?$/, 'Enter a nonnegative amount with up to two decimal places');
const currency = z.string().regex(/^[A-Z]{3}$/, 'Enter a three-letter currency code');
const version = z.coerce.number().int().nonnegative();
const id = { id: uuid };
const assetVersion = { ...id, version };
const identity = {
  name: text, code: text, category_id: uuid, brand: text.nullish(),
  model: text.nullish(), serial: text.nullish(), description: note.nullish(),
};
export const conditions = ['new', 'good', 'fair', 'poor', 'unserviceable'] as const;
export const operationalStates = ['unknown', 'working', 'degraded', 'out_of_service'] as const;
export const lifecycles = ['registered', 'inventory', 'deployed', 'retired', 'disposed'] as const;
export const financialFields = {
  purchase_price: amount.nullish(), currency: currency.nullish(), acquisition_date: date.nullish(),
  supplier_id: uuid.nullish(), purchase_order: text.nullish(), invoice: text.nullish(), classification: text.nullish(),
  useful_life_months: z.coerce.number().int().positive().max(1200).nullish(),
  salvage_value: amount.nullish(), in_service_date: date.nullish(),
};
export const technicalFields = {
  condition: z.enum(conditions).nullish(), operational_status: z.enum(operationalStates).optional(),
  specifications: z.record(z.string().trim().min(1).max(100), z.string().max(1000)).optional(),
  warranty_start: date.nullish(), warranty_expires: date.nullish(), warranty_provider: text.nullish(),
  remarks: note.nullish(),
};
export const balanceFields = {
  as_of: date, currency, annual_depreciation: amount.nullish(),
  accumulated_depreciation: amount.nullish(), net_book_value: amount.nullish(),
};
export const commands = {
  register: z.strictObject({ ...identity, department_id: uuid }),
  identity: z.strictObject({ ...identity, ...assetVersion }),
  finance: z.strictObject({ ...financialFields, ...assetVersion }),
  technical: z.strictObject({ ...technicalFields, ...assetVersion }),
  balance: z.strictObject({ ...id, ...balanceFields }),
  move: z.strictObject({ ...assetVersion, department_id: uuid, location_id: uuid, employee_id: uuid.nullish(),
    movement: z.enum(['stock', 'deploy', 'assign', 'transfer', 'return']), reason: note.nullish() }),
  maintenance_open: z.strictObject({ ...id, kind: z.enum(['maintenance', 'repair']), date, description: note,
    unavailable: z.boolean().optional() }),
  maintenance_close: z.strictObject({ ...id, record_id: uuid, date, outcome: note }),
  retire: z.strictObject({ ...assetVersion, reason: note }),
  dispose: z.strictObject({ ...assetVersion, date, method: text, reference: text.nullish() }),
  post_disposal: z.strictObject({ ...id, date, reference: text.nullish(), proceeds: amount.nullish(),
    currency: currency.nullish(), not_applicable: z.boolean().optional() }),
  archive: z.strictObject({ ...assetVersion, reason: note }),
};
export type AssetCommand = keyof typeof commands;
export const listFilters = z.object({
  q: z.string().trim().max(160).optional(), category: uuid.optional(), department: uuid.optional(),
  location: uuid.optional(), lifecycle: z.enum(lifecycles).optional(), operational: z.enum(operationalStates).optional(),
  acquiredFrom: date.optional(), acquiredTo: date.optional(), cursor: z.string().max(12000).optional(),
  attention: z.enum(['available','maintenance','incomplete']).optional(),
  archived: z.enum(['yes']).optional(),
});

export function formPayload(form: FormData) {
  const result: Record<string, unknown> = {};
  for (const [key, value] of form.entries()) {
    if (key.startsWith('$ACTION_') || key.startsWith('_') || typeof value !== 'string') continue;
    if (key === 'unavailable' || key === 'not_applicable' || key === 'active') {
      result[key] = value === 'true' || value === 'on';
    } else if (key === 'specifications' || key === 'spec_fields') {
      result[key] = value.trim() ? JSON.parse(value) : {};
    } else {
      result[key] = value.trim() || null;
    }
  }
  return result;
}

export function isAssetCommand(value: string): value is AssetCommand {
  return Object.hasOwn(commands, value);
}
