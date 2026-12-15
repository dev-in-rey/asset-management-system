import type { Fields, ListColumn } from '../../../shared/server/sharepoint/graph.ts';

export const registryQueryColumns = [
  'AssetGuid','AssetName','NameSearch','SerialSearch','CategoryGuid','DepartmentGuid','QueryBucket','DepartmentBucket','Lifecycle',
] as const;

const indexed = new Set(['AssetGuid','NameSearch','SerialSearch','CategoryGuid','DepartmentGuid','QueryBucket','DepartmentBucket']);

export function registrySchemaIssues(columns: ListColumn[]) {
  const actual = new Map(columns.map((column) => [column.name,column]));
  return registryQueryColumns.flatMap((name) => {
    const column = actual.get(name);
    if (!column) return [`${name} is missing.`];
    if (name === 'Lifecycle' ? !column.choice : !column.text) return [`${name} has an incompatible column type.`];
    if (indexed.has(name) && !column.indexed) return [`${name} needs a SharePoint index.`];
    if (name === 'AssetGuid' && !column.enforceUniqueValues) return ['AssetGuid must enforce unique values.'];
    return [];
  });
}

export function registryBucketReady(fields: Fields) {
  const asset = typeof fields.AssetGuid === 'string' ? fields.AssetGuid : '';
  const department = typeof fields.DepartmentGuid === 'string' ? fields.DepartmentGuid : '';
  const guid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  if (!guid.test(asset) || !guid.test(department)) return false;
  const bucket = String(parseInt(asset.slice(-2),16)%32).padStart(2,'0');
  return fields.QueryBucket === bucket && fields.DepartmentBucket === `${department}:${bucket}`;
}
