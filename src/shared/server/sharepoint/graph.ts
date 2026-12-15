export type Fields = Record<string, unknown>;
export type ListItem = { id: string; eTag?: string; '@odata.etag'?: string; fields: Fields };
type Page<T> = { value: T[]; '@odata.nextLink'?: string };
type RequestOptions = { method?: 'GET' | 'POST' | 'PATCH'; body?: Fields; etag?: string };

export class GraphError extends Error {
  readonly status: number;
  readonly retryAfter?: number;
  readonly requestId?: string;

  constructor(status: number, retryAfter?: number, requestId?: string) {
    super(`Microsoft Graph returned HTTP ${status}`);
    this.status = status;
    this.retryAfter = retryAfter;
    this.requestId = requestId;
  }
}

const root = new URL('https://graph.microsoft.com/v1.0/');
const idPattern = /^[a-zA-Z0-9.,_-]+$/;
const fieldPattern = /^[a-zA-Z][a-zA-Z0-9_]*$/;
export const escapeLiteral = (value: string) => "'" + value.replaceAll("'", "''") + "'";

function checkedSegment(value: string) {
  if (!idPattern.test(value) || value === '.' || value === '..') throw new Error('Invalid SharePoint resource ID');
  return encodeURIComponent(value);
}

function retryDelay(value: string | null, attempt: number) {
  if (value) {
    if (/^\d+$/.test(value)) return Number(value) * 1000;
    const date = Date.parse(value);
    if (!Number.isNaN(date)) return Math.max(0, date - Date.now());
  }
  return 250 * 2 ** attempt + Math.random() * 200;
}

export function condition(field: string, operator: 'eq' | 'startswith', value: string) {
  if (!fieldPattern.test(field)) throw new Error('Invalid SharePoint column name');
  const expression = `fields/${field}`;
  return operator === 'eq' ? `${expression} eq ${escapeLiteral(value)}` : `startswith(${expression},${escapeLiteral(value)})`;
}

export class GraphLists {
  private readonly siteId: string;
  private readonly getAccessToken: () => Promise<string>;
  private readonly transport: typeof fetch;

  constructor(siteId: string, getAccessToken: () => Promise<string>, transport: typeof fetch = fetch) {
    this.siteId = siteId;
    this.getAccessToken = getAccessToken;
    this.transport = transport;
  }

  private items(listId: string) {
    return `sites/${checkedSegment(this.siteId)}/lists/${checkedSegment(listId)}/items`;
  }

  listMetadata(listId: string) {
    return this.request<{displayName?: string}>(`sites/${checkedSegment(this.siteId)}/lists/${checkedSegment(listId)}?$select=displayName`);
  }

  async listColumns(listId: string) {
    const endpoint = new URL(`sites/${checkedSegment(this.siteId)}/lists/${checkedSegment(listId)}/columns`,root);
    endpoint.searchParams.set('$select','name,indexed,enforceUniqueValues,text,choice');
    const fields: ListColumn[] = [];
    let next: URL | undefined = endpoint;
    for (let request = 0; next && request < 5; request++) {
      if (next.origin !== endpoint.origin || decodeURIComponent(next.pathname) !== decodeURIComponent(endpoint.pathname)) {
        throw new Error('Unexpected SharePoint column continuation');
      }
      const page: Page<ListColumn> = await this.request(next);
      fields.push(...page.value);
      next = page['@odata.nextLink'] ? new URL(page['@odata.nextLink']) : undefined;
    }
    if (next) throw new Error('SharePoint column verification exceeded its page budget');
    return fields;
  }

  private async request<T>(path: string | URL, options: RequestOptions = {}): Promise<T> {
    const target = new URL(path, root);
    if (target.origin !== root.origin || !target.pathname.startsWith(root.pathname) || target.username || target.password) {
      throw new Error('Unexpected Microsoft Graph endpoint');
    }
    for (let attempt = 0; ; attempt++) {
      const token = await this.getAccessToken();
      const result = await this.transport(target, {
        method: options.method ?? 'GET',
        headers: {
          authorization: `Bearer ${token}`,
          accept: 'application/json',
          ...(options.body ? { 'content-type': 'application/json' } : {}),
          ...(options.etag ? { 'if-match': options.etag } : {}),
        },
        body: options.body ? JSON.stringify(options.body) : undefined,
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
      });
      if (result.ok) return result.json() as Promise<T>;
      const delay = retryDelay(result.headers.get('retry-after'), attempt);
      await result.body?.cancel();
      if (![429, 503].includes(result.status) || options.method || attempt >= 2 || delay > 3000) {
        throw new GraphError(result.status, Math.ceil(delay / 1000), result.headers.get('request-id') ?? undefined);
      }
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }

  async page(listId: string, columns: readonly string[], filter?: string, next?: string, size = 100) {
    const endpoint = new URL(this.items(listId), root);
    if (columns.some((field) => !fieldPattern.test(field))) throw new Error('Invalid SharePoint field projection');
    const limit = Math.max(1, Math.min(100, size));
    let response: Page<ListItem>;
    if (next) {
      const target = new URL(next);
      if (target.origin !== endpoint.origin || decodeURIComponent(target.pathname) !== decodeURIComponent(endpoint.pathname)) {
        throw new Error('Unexpected SharePoint continuation');
      }
      response = await this.request<Page<ListItem>>(target);
    } else {
      endpoint.searchParams.set('$expand', `fields($select=${columns.join(',')})`);
      endpoint.searchParams.set('$top', String(limit));
      if (filter) endpoint.searchParams.set('$filter', filter);
      response = await this.request<Page<ListItem>>(endpoint);
    }
    if (!Array.isArray(response.value) || response.value.length > limit) throw new Error('SharePoint returned an unexpected page size');
    return response;
  }

  async drive(listId: string) {
    return this.request<{id:string}>(`sites/${checkedSegment(this.siteId)}/lists/${checkedSegment(listId)}/drive?$select=id`);
  }

  async uploadSession(listId: string, name: string) {
    const {id} = await this.drive(listId);
    return this.request<{uploadUrl:string; expirationDateTime:string}>(
      `drives/${checkedSegment(id)}/root:/${checkedSegment(name)}:/createUploadSession`,
      {method:'POST',body:{item:{'@microsoft.graph.conflictBehavior':'fail',name}}});
  }

  async putFile(listId: string, name: string, bytes: Buffer) {
    const {id} = await this.drive(listId);
    const url = new URL(`drives/${checkedSegment(id)}/root:/${checkedSegment(name)}:/content`,root);
    url.searchParams.set('@microsoft.graph.conflictBehavior','fail');
    const result = await this.transport(url,{method:'PUT',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(45000),
      headers:{authorization:`Bearer ${await this.getAccessToken()}`,'content-type':'application/octet-stream'},body:Uint8Array.from(bytes)});
    if (!result.ok) throw new GraphError(result.status,undefined,result.headers.get('request-id') ?? undefined);
    await result.body?.cancel();
  }

  async updateFileMetadata(listId: string, name: string, fields: Fields) {
    const {id} = await this.drive(listId);
    const item = await this.request<ListItem>(`drives/${checkedSegment(id)}/root:/${checkedSegment(name)}:/listItem`);
    return this.update(listId,item,fields);
  }

  async downloadFile(listId: string, name: string, limit: number) {
    const {id} = await this.drive(listId);
    const result = await this.transport(new URL(`drives/${checkedSegment(id)}/root:/${checkedSegment(name)}:/content`,root),{
      headers:{authorization:`Bearer ${await this.getAccessToken()}`}, redirect:'manual', cache:'no-store', signal:AbortSignal.timeout(15000),
    });
    if (result.status===404) return null;
    const location = result.headers.get("location");
    const target = location ? new URL(location) : null;
    if (target && (target.protocol!=='https:' || target.username || target.password)) throw new Error('Invalid SharePoint download URL');
    const file = target && [301,302,303,307,308].includes(result.status) ? await this.transport(target,{redirect:'error',cache:'no-store',
      signal:AbortSignal.timeout(30000)}) : result;
    if (!file.ok || !file.body) throw new GraphError(file.status,undefined,file.headers.get('request-id') ?? undefined);
    const reader = file.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.length;
      if (size>limit) { await reader.cancel(); throw new Error('SharePoint returned a file larger than its registered size'); }
      chunks.push(chunk.value);
    }
    return Buffer.concat(chunks,size);
  }

  async recent(listId: string, columns: readonly string[],filter?: string) {
    const endpoint = new URL(this.items(listId),root);
    endpoint.searchParams.set('$expand', 'fields($select='+columns.join(',')+')');
    endpoint.searchParams.set('$orderby','createdDateTime desc');
    if (filter) endpoint.searchParams.set('$filter',filter);
    endpoint.searchParams.set('$top','100');
    return this.request<Page<ListItem>>(endpoint);
  }

  async one(listId: string, columns: readonly string[], field: string, value: string) {
    const page = await this.page(listId, columns, condition(field, 'eq', value), undefined, 2);
    if (page.value.length > 1 || page['@odata.nextLink']) throw new Error('SharePoint unique-key invariant violated');
    return page.value[0];
  }

  create(listId: string, fields: Fields) {
    return this.request<ListItem>(this.items(listId), { method: 'POST', body: { fields } });
  }

  update(listId: string, item: ListItem, fields: Fields) {
    const etag = item.eTag ?? item['@odata.etag'];
    if (!etag || etag === '*') throw new Error('A concrete SharePoint ETag is required');
    return this.request<Fields>(`${this.items(listId)}/${checkedSegment(item.id)}/fields`, { method: 'PATCH', etag, body: fields });
  }
}

export type ListColumn = { name: string; indexed?: boolean; enforceUniqueValues?: boolean; text?: object; choice?: object };
