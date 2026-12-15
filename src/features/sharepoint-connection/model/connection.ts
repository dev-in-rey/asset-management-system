import 'server-only';
import type { Actor } from '@/features/auth/model/session';
import { sharePointConnectionConfigured } from '@/shared/server/data-provider';
import { GraphError } from '@/shared/server/sharepoint/graph';
import { sharePointList } from '@/shared/server/sharepoint/client';
import { sharePointSchema } from '@/shared/server/sharepoint/schema';
import { sharePointIdentity } from '@/features/auth/model/access';
import { registryBucketReady, registryQueryColumns, registrySchemaIssues } from './registry-schema';

export async function sharePointWorkspaceAccess(actor: Actor) {
  if (!actor.tenant || !sharePointConnectionConfigured()) return { state:'unconfigured' } as const;
  try {
    const identity = await sharePointIdentity(actor.tenant,actor.subject);
    if (!identity.user || !identity.grants.length) return { state:'pending' } as const;
    return { state:'ready', user:identity.user, grants:identity.grants } as const;
  } catch (error) {
    if (error instanceof GraphError) {
      console.error('SharePoint workspace access check failed',{status:error.status,requestId:error.requestId});
    } else {
      console.error('SharePoint workspace access check failed');
    }
    return { state:'unavailable' } as const;
  }
}

function failure(label: string, error: unknown) {
  if (error instanceof GraphError) {
    if (error.status === 401 || error.status === 403) return `${label} denied access. Check the approved application’s list grant.`;
    if (error.status === 404) return `${label} was not found. Check the site and list IDs.`;
    if (error.status === 429 || error.status >= 500) return `${label} is temporarily unavailable. Try again shortly.`;
  }
  return `${label} could not be checked. Verify the server configuration and try again.`;
}

export async function verifySharePointConnection() {
  const resources = sharePointSchema.filter((resource)=>resource.urlName!=='Assets');
  const problems: string[] = [];
  for (let start=0;start<resources.length;start+=6) {
    const results = await Promise.all(resources.slice(start,start+6).map(async (resource)=>{
      try {
        const {graph,id,fields} = sharePointList(resource.urlName);
        const columns = new Map((await graph.listColumns(id)).map((column)=>[column.name,column]));
        const issues = resource.columns.filter((expected)=>{
          const actual = columns.get(expected.name);
          return !actual || (expected.indexed && !actual.indexed) || (expected.unique && !actual.enforceUniqueValues);
        });
        if (resource.kind==='library') await graph.drive(id);
        else if (!issues.length) await graph.page(id,fields,undefined,undefined,1);
        return issues.map((column)=>resource.urlName+'.'+column.name+' needs a schema update.');
      } catch (error) { return [failure(resource.urlName,error)]; }
    }));
    problems.push(...results.flat());
  }
  let sample = {count:0,invalid:0};
  let displayName = 'Assets';
  try {
    const {graph,id} = sharePointList('Assets');
    const [list,columns] = await Promise.all([graph.listMetadata(id),graph.listColumns(id)]);
    displayName = list.displayName || displayName;
    if (displayName !== 'Assets') problems.push('The configured list does not have the expected Assets display name.');
    const schemaIssues = registrySchemaIssues(columns);
    problems.push(...schemaIssues);
    if (!schemaIssues.length) {
      const page = await graph.page(id,registryQueryColumns,undefined,undefined,10);
      sample = {count:page.value.length,invalid:page.value.filter((row) => !registryBucketReady(row.fields)).length};
      if (sample.invalid) {
        problems.push(`${sample.invalid} of ${sample.count} sampled rows have missing or invalid registry buckets. Ask the list custodian to repair their indexing fields.`);
      }
    }
  } catch (error) { problems.push(failure('Assets',error)); }
  return {displayName,problems,sample};
}
