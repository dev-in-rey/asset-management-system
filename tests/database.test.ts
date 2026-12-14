import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const accounting = '10000000-0000-4000-8000-000000000001';
const technical = '10000000-0000-4000-8000-000000000002';
const viewer = '10000000-0000-4000-8000-000000000003';
const admin = '10000000-0000-4000-8000-000000000004';
const department = '20000000-0000-4000-8000-000000000001';
const secondDepartment = '20000000-0000-4000-8000-000000000002';
const category = '30000000-0000-4000-8000-000000000001';
const location = '40000000-0000-4000-8000-000000000001';
const key = '50000000-0000-4000-8000-000000000001';

test('migrations enforce role, identity, transaction, movement and import rules', async () => {
  const db = await PGlite.create();
  try {
    const directory = new URL('../supabase/migrations/', import.meta.url);
    for (const migration of (await readdir(directory)).sort()) {
      await db.exec(await readFile(new URL(migration, directory), 'utf8'));
    }
    await db.exec(`
      insert into itams.departments(id,code,name) values('${department}','OPS','Operations'),('${secondDepartment}','FIN','Finance');
      insert into itams.asset_categories(id,code,name) values('${category}','IT','Equipment');
      insert into itams.locations(id,code,name,kind) values('${location}','HQ','Head office','building');
      insert into itams.users(id,auth_subject,email,name,active) values
        ('${accounting}','${accounting}','a@example.test','Accounting',true),
        ('${technical}','${technical}','t@example.test','Technical',true),
        ('${viewer}','${viewer}','v@example.test','Viewer',true),
        ('${admin}','${admin}','m@example.test','Admin',true);
      insert into itams.user_roles(user_id,role_id,department_id) values
        ('${accounting}','accounting',null),('${technical}','technical',null),
        ('${viewer}','viewer','${secondDepartment}'),('${admin}','admin',null);
    `);
    async function as(subject: string, assurance = 'aal2') {
      await db.exec('reset role; set role itams_app');
      await db.query("select set_config('itams.subject',$1,false),set_config('itams.aal',$2,false)", [subject, assurance]);
    }
    async function command(action: string, payload: Record<string, unknown>, request: string | null = null) {
      const { rows } = await db.query<{ result: { id: string } }>(
        'select itams.asset_command($1,$2::jsonb,$3::uuid) result', [action, JSON.stringify(payload), request],
      );
      return rows[0].result.id;
    }
    await as(accounting, 'aal1');
    const registration = { name: 'Workstation', code: '00123', category_id: category, department_id: department };
    await assert.rejects(command('register', registration), /Access denied/);
    await as(accounting);
    const id = await command('register', registration, key);
    assert.equal(await command('register', registration, key), id);
    await assert.rejects(command('register', registration), /already reserved/);
    await assert.rejects(db.exec('update itams.assets set name=\'Unauthorized\''), /permission denied/);
    await command('finance', { id, version: 0, purchase_price: '100.00', currency: 'PHP', acquisition_date: '2026-01-01' });
    await assert.rejects(command('technical', { id, version: 0, condition: 'good' }), /Access denied/);
    await as(technical);
    assert.equal((await db.query('select * from itams.asset_financial_details')).rows.length, 0);
    await command('technical', { id, version: 0, condition: 'good', operational_status: 'working' });
    await assert.rejects(command('finance', { id, version: 1, purchase_price: '1.00', currency: 'PHP' }), /Access denied/);
    await command('move', { id, version: 1, department_id: department, location_id: location, movement: 'stock' });
    await command('move', { id, version: 2, department_id: department, location_id: location, movement: 'deploy' });
    await assert.rejects(command('move', { id, version: 2, department_id: secondDepartment, location_id: location, movement: 'transfer' }), /changed/);
    await as(viewer);
    assert.equal((await db.query('select id from itams.assets')).rows.length, 0);
    await as(technical);
    await command('move', { id, version: 3, department_id: secondDepartment, location_id: location, movement: 'transfer' });
    await as(viewer);
    assert.equal((await db.query('select id from itams.assets')).rows.length, 1);
    assert.deepEqual((await db.query('select department_id from itams.asset_assignments')).rows, [{ department_id: secondDepartment }]);
    assert.equal((await db.query('select * from itams.asset_financial_details')).rows.length, 0);
    await as(admin);
    await command('identity', { ...registration, id, version: 4, code: '00124' });
    assert.deepEqual((await db.query('select normalized,is_current from itams.asset_codes order by normalized')).rows,
      [{ normalized: '00123', is_current: false }, { normalized: '00124', is_current: true }]);

    async function importCommand(action: string, payload: Record<string, unknown>) {
      return (await db.query<{ result: { id: string } }>('select itams.import_command($1,$2::jsonb) result',
        [action, JSON.stringify(payload)])).rows[0].result.id;
    }
    async function claim() {
      await db.exec('reset role; set role itams_worker');
      return (await db.query<{ job: { id: string; lease: string } }>('select itams.claim_import() job')).rows[0].job;
    }
    await as(accounting);
    const batch = await importCommand('upload', { source: 'accounting', filename: 'source.csv', checksum: 'a'.repeat(64), bytes: 10 });
    await importCommand('map', { id: batch, mapping: { code: 'Code' } });
    const parser = await claim();
    const staged = [
      { row_number: 2, raw: { Code: '00123' }, normalized: { code: '00123', domain: { invoice: 'INV-1' } }, fingerprint: 'match-a' },
      { row_number: 3, raw: { Code: '0042' }, normalized: { code: '0042', name: 'Legacy terminal', category_id: category,
        department_id: department, domain: { purchase_price: '25.00', currency: 'PHP' } }, fingerprint: 'create-a' },
      { row_number: 4, raw: { Code: '00124' }, normalized: { code: '00124', serial: 'Conflicting serial', name: 'Conflicting name',
        domain: { invoice: 'INV-OTHER' } }, fingerprint: 'ambiguous-a' },
    ];
    await db.query('select itams.stage_import($1,$2,$3::jsonb)', [parser.id, parser.lease, JSON.stringify(staged)]);
    await db.query('select itams.finish_preview($1,$2)', [parser.id, parser.lease]);
    await as(accounting);
    const preview = (await db.query<{ id: string; classification: string }>(
      'select id,classification from itams.import_records order by row_number')).rows;
    assert.deepEqual(preview.map((row) => row.classification), ['matched', 'accounting_only', 'conflict']);
    await assert.rejects(importCommand('approve', { id: batch, revision: 1 }), /Resolve or defer/);
    await importCommand('resolve', { id: batch, record_id: preview[2].id, decision: 'defer', reason: 'Confirm physical identity' });
    await importCommand('approve', { id: batch, revision: 2 });
    await as(admin);
    assert.equal((await db.query('select id from itams.import_records')).rows.length, 0);
    assert.deepEqual((await db.query('select row_count from itams.import_counts($1)', [batch])).rows, [{ row_count: 3 }]);
    await importCommand('confirm', { id: batch, revision: 2 });
    const applier = await claim();
    await db.query('select itams.apply_import($1,$2,20)', [applier.id, applier.lease]);
    await as(accounting);
    assert.deepEqual((await db.query('select purchase_price,invoice from itams.asset_financial_details order by purchase_price')).rows,
      [{ purchase_price: '25.00', invoice: null }, { purchase_price: '100.00', invoice: 'INV-1' }]);
    assert.deepEqual((await db.query('select state from itams.import_records order by row_number')).rows,
      [{ state: 'applied' }, { state: 'applied' }, { state: 'deferred' }]);

    await as(technical);
    const techBatch = await importCommand('upload',{ source:'technical',filename:'inventory.xlsx',checksum:'b'.repeat(64),bytes:20 });
    await importCommand('map',{ id:techBatch,mapping:{code:'Code'} });
    const techParse = await claim();
    const techRows = [{ row_number:2, raw:{Code:'TECH-004'},fingerprint:'technical-placement',
      normalized:{ code:'TECH-004',name:'Support tablet',category_id:category,department_id:department,
        domain:{condition:'good'},placement:{location_id:location,employee_id:null} } }];
    await db.query('select itams.stage_import($1,$2,$3::jsonb)',[techParse.id,techParse.lease,JSON.stringify(techRows)]);
    await db.query('select itams.finish_preview($1,$2)',[techParse.id,techParse.lease]);
    await as(technical);
    await importCommand('approve',{id:techBatch,revision:1});
    await as(admin);
    await importCommand('confirm',{id:techBatch,revision:1});
    const techApply = await claim();
    await db.query('select itams.apply_import($1,$2,20)',[techApply.id,techApply.lease]);
    await as(technical);
    assert.deepEqual((await db.query(`select a.lifecycle,x.location_id,t.condition from itams.assets a
      join itams.asset_codes c on c.asset_id=a.id join itams.asset_assignments x on x.asset_id=a.id and x.ended_at is null
      join itams.asset_technical_details t on t.asset_id=a.id where c.normalized='TECH-004'`)).rows,
      [{ lifecycle:'inventory',location_id:location,condition:'good' }]);

    await as(accounting);
    const duplicate = await command('register',{...registration,code:'TEMP-DUP'});
    await as(admin);
    await db.query('select itams.confirm_duplicate($1,$2,1,$3)',[duplicate,id,'Scanned tags and confirmed physical identity']);
    assert.deepEqual((await db.query(`select asset_id,is_current from itams.asset_codes where normalized='TEMP-DUP'`)).rows,
      [{asset_id:id,is_current:false}]);
    assert.deepEqual((await db.query('select canonical_id from itams.assets where id=$1',[duplicate])).rows,[{canonical_id:id}]);

    await as(technical);
    await assert.rejects(command('retire',{id,version:6}),/retirement reason/);
    await command('retire',{id,version:6,reason:'Equipment replaced'});
    await command('dispose',{id,version:7,date:'2026-01-02',method:'Certified recycling'});
    assert.deepEqual((await db.query('select itams.financial_disposal($1) details',[id])).rows,[{details:null}]);
    await as(admin);
    await assert.rejects(command('archive',{id,version:8,reason:'Disposal complete'}),/financial disposal/);
    await as(accounting);
    await command('post_disposal',{id,date:'2026-01-02',reference:'POST-123',currency:'PHP',proceeds:'10.00'});
    const post = (await db.query<{ details: { reference: string } }>('select itams.financial_disposal($1) details',[id])).rows[0].details;
    assert.equal(post.reference,'POST-123');
    await as(admin);
    await command('archive',{id,version:8,reason:'Disposal complete'});
    assert.equal((await db.query('select id from itams.assets where id=$1 and archived_at is not null',[id])).rows.length,1);
  } finally {
    await db.close();
  }
});
