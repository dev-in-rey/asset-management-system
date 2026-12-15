import 'server-only';
import { z } from 'zod';
import { confidentialClient } from './entra';
import { GraphLists } from './graph';
import { getResource } from './schema';

const clients = new Map<string, GraphLists>();

export function sharePointList(name: string) {
  const resource = getResource(name);
  const prefix = resource.site === 'core' ? 'SPO_CORE' : 'SPO_FINANCE';
  const site = z.string().min(1).parse(process.env[`${prefix}_SITE_ID`]);
  const ids = z.record(z.string(), z.uuid()).parse(JSON.parse(process.env[`${prefix}_LIST_IDS`] ?? '{}'));
  const id = ids[name];
  if (!id) throw new Error(`Missing configured SharePoint list ID for ${name}`);
  let graph = clients.get(prefix);
  if (!graph) {
    graph = new GraphLists(site, async () => {
      const result = await confidentialClient(prefix).acquireTokenByClientCredential({
        scopes: ['https://graph.microsoft.com/.default'],
      });
      if (!result?.accessToken) throw new Error('Unable to acquire the SharePoint application token');
      return result.accessToken;
    });
    clients.set(prefix, graph);
  }
  return { graph, id, fields: ['Title', 'Created', 'Modified', ...resource.columns.map((field) => field.name)] };
}
