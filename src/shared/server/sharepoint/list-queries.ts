import 'server-only';
import { DomainError } from '@/shared/server/errors';
import { sharePointList } from './client';
import type { ListItem } from './graph';

export async function one(list: string, field: string, value: string) {
  const {graph,id,fields} = sharePointList(list);
  return graph.one(id,fields,field,value);
}

export async function bounded(list: string, filter?: string, limit = 500) {
  const {graph,id,fields} = sharePointList(list);
  const values: ListItem[] = [];
  let next: string | undefined;
  do {
    const page = await graph.page(id,fields,filter,next);
    values.push(...page.value);
    next = page['@odata.nextLink'];
    if (values.length > limit || (values.length === limit && next)) {
      throw new DomainError('This selection exceeds the interactive SharePoint read limit.',422);
    }
  } while (next);
  return values;
}
