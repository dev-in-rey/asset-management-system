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
