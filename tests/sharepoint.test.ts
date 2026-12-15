import assert from 'node:assert/strict';
import { test } from 'node:test';
import { condition, GraphError, GraphLists } from '../src/modules/sharepoint/graph.ts';
import { fromMinorUnits, normalizeCode, toMinorUnits } from '../src/modules/sharepoint/codec.ts';
import { sharePointSchema } from '../src/modules/sharepoint/schema.ts';
import { registerSharePointAsset, type RegistrationStore } from '../src/modules/sharepoint/registration.ts';
import type { ListItem } from '../src/modules/sharepoint/graph.ts';
import { canReadAsset, canReadFinancialAsset } from '../src/modules/sharepoint/policy.ts';

function fixture(...replies: Response[]) {
  const requests: {url: URL; init?: RequestInit}[] = [];
  const transport: typeof fetch = async (input,init) => {
    requests.push({url:new URL(String(input)),init});
    const result = replies.shift();
    if (!result) throw new Error('Unexpected Graph request');
    return result;
  };
  return { requests, lists:new GraphLists('test.example,site,web', async () => 'test-token', transport) };
}

test('Graph reads use indexed field filters and Microsoft continuations',async () => {
  const next = 'https://graph.microsoft.com/v1.0/sites/test.example,site,web/lists/asset-list/items?$skiptoken=page2';
  const {requests,lists} = fixture(Response.json({value:[],'@odata.nextLink':next}),Response.json({value:[]}));
  const first = await lists.page('asset-list',['AssetGuid','NameSearch'],condition('NameSearch','startswith',"O'Brien"));
  await lists.page('asset-list',['AssetGuid'],undefined,first['@odata.nextLink']);
  assert.equal(requests[0].url.searchParams.get('$filter'),"startswith(fields/NameSearch,'O''Brien')");
  assert.equal(requests[1].url.href,next);
  await assert.rejects(lists.page('asset-list',['AssetGuid'],undefined,'https://external.example/items'),/Unexpected SharePoint continuation/);
  await assert.rejects(lists.page('asset-list',['AssetGuid'],undefined,next.replace('asset-list','finance-list')),/Unexpected SharePoint continuation/);
  assert.equal(requests.length,2);
});

test('Graph retries throttled reads and requires real ETags for writes',async () => {
  const {requests,lists} = fixture(new Response(null,{status:429,headers:{'retry-after':'0'}}),
    Response.json({value:[]}),new Response(null,{status:412}));
  await lists.page('asset-list',['AssetGuid']);
  assert.equal(requests.length,2);
  assert.throws(() => lists.update('asset-list',{id:'42',fields:{},eTag:'*'},{}),/concrete SharePoint ETag/);
  await assert.rejects(lists.update('asset-list',{id:'42',fields:{},eTag:'"4"'},{NameSearch:'REVISED'}),
    (error: unknown) => error instanceof GraphError && error.status===412);
  assert.equal(new Headers(requests[2].init?.headers).get('If-Match'),'"4"');
  assert.equal(requests.length,3);
});

test('schema keys are constrained and sensitive data is provisioned separately',() => {
  const names = sharePointSchema.map((resource) => resource.urlName);
  assert.equal(new Set(names).size,names.length);
  for (const resource of sharePointSchema) {
    assert.equal(new Set(resource.columns.map((column) => column.name)).size,resource.columns.length);
    assert.ok(resource.columns.filter((column) => column.indexed).length<=20);
    assert.ok(resource.columns.filter((column) => column.unique).every((column) => column.indexed && column.required));
  }
  const finance = sharePointSchema.find((resource) => resource.urlName==='AssetFinance');
  assert.equal(finance?.site,'finance');
  assert.equal(finance?.columns.find((column) => column.name==='PurchasePriceMinor')?.kind,'minor');
  assert.equal(toMinorUnits('9999999999999999.99'),'999999999999999999');
  assert.equal(fromMinorUnits('999999999999999999'),'9999999999999999.99');
  assert.equal(fromMinorUnits(toMinorUnits('-0.10')),'-0.10');
  assert.equal(fromMinorUnits(null),null);
  assert.equal(normalizeCode('  0004-é  '),'0004-É');
});

test('finance grants intersect asset visibility and archived assets remain restricted', () => {
  const viewer = {role_id:'viewer',department_id:'it'};
  const finance = {role_id:'financial_read',department_id:null};
  assert.equal(canReadAsset([viewer],'it',false),true);
  assert.equal(canReadAsset([viewer],'it',true),false);
  assert.equal(canReadAsset([viewer],null,false),false);
  assert.equal(canReadFinancialAsset([viewer],'it',false),false);
  assert.equal(canReadFinancialAsset([finance],'it',false),false);
  assert.equal(canReadFinancialAsset([viewer,finance],'it',false),true);
  assert.equal(canReadFinancialAsset([viewer,finance],'finance',false),false);
  assert.equal(canReadFinancialAsset([{role_id:'admin',department_id:null}],'finance',false),false);
});

test('registration reserves a code and resumes an interrupted write without publishing two assets',async () => {
  const items = new Map<string,ListItem[]>();
  let next = 0;
  let rejectAudit = true;
  const store: RegistrationStore = {
    async get(list, key, value) { return structuredClone(items.get(list)?.find((item) => item.fields[key] === value)); },
    async insert(list, fields) {
      if (list === 'AuditEvents' && rejectAudit) throw new GraphError(503);
      const rows = items.get(list) ?? [];
      const key = list === 'Assets' ? 'AssetGuid' : list === 'AssetCodes' ? 'NormalizedCode'
        : list === 'AuditEvents' ? 'EventKey' : list === 'Operations' ? 'OperationKey' : 'Title';
      if (rows.some((row) => row.fields[key] === fields[key])) throw new GraphError(409);
      const item = {id:String(++next),eTag:'1',fields};
      rows.push(item);
      items.set(list,rows);
      return structuredClone(item);
    },
    async patch(list,item,fields) {
      const current = items.get(list)?.find((row) => row.id === item.id);
      if (!current || current.eTag !== item.eTag) throw new GraphError(412);
      current.fields = {...current.fields,...fields};
      current.eTag = String(Number(current.eTag)+1);
    },
  };
  await store.insert('Departments',{Title:'IT',DepartmentGuid:'dept',Active:true});
  await store.insert('EquipmentCategories',{Title:'Laptops',CategoryGuid:'cat',Active:true});
  await store.insert('Operations',{Title:'Freeze',OperationKey:'control:write-freeze',State:'complete'});
  const actor = {id:'actor',roles:['technical']};
  const input = {name:'Laptop',code:'00042',department_id:'dept',category_id:'cat'};
  await assert.rejects(registerSharePointAsset(store,actor,input,'request'),/503/);
  assert.equal(items.get('Assets')?.length,1);
  assert.ok(items.get('Assets')?.[0].fields.PendingOperationGuid);
  rejectAudit = false;
  const result = await registerSharePointAsset(store,actor,input,'request');
  assert.deepEqual(await registerSharePointAsset(store,actor,input,'request'),result);
  assert.equal(items.get('Assets')?.[0].fields.PendingOperationGuid,null);
  assert.equal(items.get('AuditEvents')?.length,1);
  await assert.rejects(registerSharePointAsset(store,actor,input,'other-request'),/already reserved/);
  await assert.rejects(registerSharePointAsset(store,actor,{...input,name:'Changed'},'request'),/bound to another request/);
  assert.equal(items.get('Assets')?.length,1);
});
