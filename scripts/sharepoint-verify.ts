import { z } from 'zod';
import { sharePointSchema } from '../src/shared/server/sharepoint/schema.ts';

const clientConfig = (site: 'core' | 'finance') => {
  const key = site.toUpperCase();
  const siteId = z.string().regex(/^[a-zA-Z0-9.,_-]+$/).parse(process.env[`SPO_${key}_SITE_ID`]);
  const ids = z.record(z.string(),z.uuid()).parse(JSON.parse(process.env[`SPO_${key}_LIST_IDS`] ?? '{}'));
  const token = z.string().min(1).parse(process.env[`ITAMS_SCHEMA_${key}_TOKEN`]);
  return {siteId,ids,token};
};
const config = {core:clientConfig('core'),finance:clientConfig('finance')};
const root = 'https://graph.microsoft.com';
const column = z.object({name:z.string(),displayName:z.string(),required:z.boolean().optional(),indexed:z.boolean().optional(),
  enforceUniqueValues:z.boolean().optional(), choice:z.object({choices:z.array(z.string())}).optional(),
  text:z.object({allowMultipleLines:z.boolean().optional()}).optional(), boolean:z.object({}).optional(),
  number:z.object({}).optional(), dateTime:z.object({}).optional(),
});
const page = z.object({value:z.array(column),'@odata.nextLink':z.url().optional()});
const errors: string[] = [];

for (const resource of sharePointSchema) {
  const {siteId,ids,token} = config[resource.site];
  const id = ids[resource.urlName];
  if (!id) { errors.push(`${resource.urlName} · missing list ID`); continue; }
  const endpoint = `/v1.0/sites/${encodeURIComponent(siteId)}/lists/${id}/columns`;
  let pending: string | undefined = root+endpoint;
  const columns = new Map<string,z.infer<typeof column>>();
  for (let request=0;pending && request<10;request++) {
    const url = new URL(pending);
    if (url.origin !== root || decodeURIComponent(url.pathname) !== decodeURIComponent(endpoint)) {
      errors.push(`${resource.urlName} · unexpected continuation`);
      break;
    }
    const response = await fetch(url,{headers:{authorization:`Bearer ${token}`},redirect:'error',signal:AbortSignal.timeout(20_000)});
    if (!response.ok) { errors.push(`${resource.urlName} · Graph HTTP ${response.status}`); break; }
    const result = page.parse(await response.json());
    for (const field of result.value) columns.set(field.name,field);
    pending = result['@odata.nextLink'];
  }
  if (pending) { errors.push(`${resource.urlName} · incomplete column inventory`); continue; }
  for (const expected of resource.columns) {
    const found = columns.get(expected.name);
    if (!found) { errors.push(`${resource.urlName}.${expected.name} · missing column`); continue; }
    const validKind = expected.kind === 'choice' ? Boolean(found.choice) :
      expected.kind === 'number' ? Boolean(found.number) :
      expected.kind === 'instant' ? Boolean(found.dateTime) :
      expected.kind === 'boolean' ? Boolean(found.boolean) :
      Boolean(found.text) && Boolean(found.text?.allowMultipleLines) === ['note','json'].includes(expected.kind);
    if (!validKind || found.displayName !== expected.displayName || Boolean(found.required) !== expected.required ||
      Boolean(found.indexed) !== expected.indexed || Boolean(found.enforceUniqueValues) !== expected.unique ||
      (expected.choices && [...(found.choice?.choices ?? [])].sort().join('|') !== [...expected.choices].sort().join('|'))) {
      errors.push(`${resource.urlName}.${expected.name} · definition mismatch`);
    }
  }
}

if (errors.length) {
  process.stderr.write(errors.join('\n')+'\n');
  process.exitCode = 1;
} else process.stdout.write(`Verified column definitions for ${sharePointSchema.length} SharePoint resources.\n`);
