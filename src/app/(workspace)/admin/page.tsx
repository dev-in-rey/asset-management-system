import Link from 'next/link';
import { requireActor } from '@/modules/auth';
import { hasGrant, identity, referenceData, type Grant, type Option } from '@/modules/assets';
import { database } from '@/modules/database';
import { adminAction } from '@/app/workspace-actions';
import { Check, Field, PageHead, Select, Status, TextArea, pick } from '@/components/fields';
import { SubmitForm } from '@/components/form';

export const metadata = { title:'Administration' };
const settings = [
  ['department','Departments','departments'],['category','Equipment categories','categories'],
  ['employee','Employees','employees'],['location','Locations','locations'],['supplier','Suppliers','suppliers'],
] as const;
const roles = [
  {id:'admin', name:'Administrator'}, {id:'accounting',name:'Accounting'}, {id:'technical',name:'Technical Support'},
  {id:'viewer',name:'Viewer / Management'}, {id:'financial_read',name:'Financial read'}, {id:'export',name:'Export'},
];

function ReferenceForm({ action,item,departments,locations }:
  { action:string; item?:Option; departments:Option[]; locations:Option[] }) {
  return <SubmitForm action={adminAction.bind(null,action)} label={item ? 'Save reference' : 'Create reference'}>
    {item && <input type="hidden" name="id" value={item.id}/>}
    <div className="form-grid">
      <Field label="Code" name="code" defaultValue={item?.code} required maxLength={160}/>
      <Field label="Name" name="name" defaultValue={item?.name} required maxLength={160}/>
      {action === 'employee' && <Select label="Department" name="department_id" values={pick(departments,item?.department_id)}
        defaultValue={item?.department_id} required/>}
      {action === 'location' && <>
        <Select label="Type" name="kind" values={['building','floor','room']} defaultValue={item?.kind} required/>
        <Select label="Parent location" name="parent_id" values={pick(locations.filter((option) => option.id !== item?.id && option.kind !== 'room'),item?.parent_id)}
          defaultValue={item?.parent_id} blank="No parent"/>
      </>}
      {action === 'category' && <TextArea label="Allowed specification keys (optional JSON object)" name="spec_fields"
        placeholder='{"Memory":"","Storage":""}' defaultValue={JSON.stringify(item?.spec_fields ?? {},null,2)}/>}
      <Check label="Active" name="active" defaultChecked={item?.active ?? true}/>
    </div>
  </SubmitForm>;
}

export default async function Admin({ searchParams }: { searchParams: Promise<{ tab?:string }> }) {
  const actor = await requireActor();
  const { user,grants } = await identity(actor);
  const query = await searchParams;
  const selected = settings.find((setting) => setting[0]===query.tab);
  if (!hasGrant(grants,'admin')) return <p className="notice error">Administration requires an administrator account.</p>;
  const reference = await referenceData(actor,true);
  const users = !selected ? await database(actor,(sql) => sql<{
    id:string;name:string;email:string;active:boolean; grants:Grant[];
  }[]>`select u.id,u.name,u.email,u.active,coalesce((select jsonb_agg(jsonb_build_object('role_id',r.role_id,
    'department_id',r.department_id) order by r.role_id,r.department_id) from itams.user_roles r where r.user_id=u.id),'[]') grants
    from itams.users u order by u.name limit 250`) : [];
  return <>
    <PageHead title="Administration" description="Manage account access and the reference data used across the registry.">
      <Link className="btn" href="/admin/audit">Open audit log</Link>
    </PageHead>
    <nav className="tabs" aria-label="Settings sections"><Link href="/admin" aria-current={selected ? undefined : 'page'}>Users</Link>
      {settings.map(([key,name]) => <Link href={`/admin?tab=${key}`} key={key} aria-current={selected?.[0]===key ? 'page' : undefined}>{name}</Link>)}</nav>
    {selected ? <>
      <section className="card pad"><h2 className="mb-3">New {selected[0]}</h2>
        <ReferenceForm action={selected[0]} departments={reference.departments} locations={reference.locations}/>
      </section>
      <section className="card pad section"><h2>{selected[1]}</h2>
        {reference[selected[2]].length ? reference[selected[2]].map((item) => <details className="py-3 border-b last:border-b-0" key={item.id}>
          <summary>{item.name} · {item.code}{item.active ? '' : ' · Inactive'}</summary>
          <div className="mt-3"><ReferenceForm action={selected[0]} item={item} departments={reference.departments} locations={reference.locations}/></div>
        </details>) : <p className="muted mt-2">No reference records have been created.</p>}
      </section>
    </> : <>
      <section className="card pad"><h2 className="mb-3">Invite a user</h2>
        <SubmitForm action={adminAction.bind(null,'invite')} label="Send invitation" confirm="Send an ITAMS invitation to this email address?">
          <div className="form-grid"><Field label="Display name" name="name" required/><Field label="Work email" name="email" type="email" required/></div>
        </SubmitForm>
      </section>
      <section className="card pad section"><h2>Users and access</h2>
        {users.map((item) => <details className="py-3 border-b last:border-b-0" key={item.id}>
          <summary>{item.name} · {item.email} <Status value={item.active ? 'active' : 'inactive'}/></summary>
          <div className="mt-3 grid-two"><div><h3>Current grants</h3>
            {item.grants.length ? item.grants.map((grant) => <div className="list-line" key={grant.role_id+(grant.department_id ?? '')}>
              <span>{roles.find((role) => role.id===grant.role_id)?.name ?? grant.role_id} · {
                reference.departments.find((dept) => dept.id===grant.department_id)?.name ?? 'Organization-wide'}</span>
              {user?.id !== item.id && <SubmitForm action={adminAction.bind(null,'revoke')} label="Revoke" danger confirm="Revoke this role grant?">
                <input type="hidden" name="id" value={item.id}/><input type="hidden" name="role_id" value={grant.role_id}/>
                <input type="hidden" name="department_id" value={grant.department_id ?? ''}/>
              </SubmitForm>}
            </div>) : <p className="muted">No role grants.</p>}</div>
            {user?.id !== item.id && <div><h3 className="mb-2">Grant role</h3><SubmitForm action={adminAction.bind(null,'grant')} label="Grant role" confirm="Grant this role and access scope?">
              <input type="hidden" name="id" value={item.id}/>
              <div className="form-grid"><Select label="Role" name="role_id" values={roles} required/>
                <Select label="Scope" name="department_id" values={[...pick(reference.departments),{id:'organization',name:'Organization-wide'}]} required/></div>
            </SubmitForm><div className="mt-3"><SubmitForm action={adminAction.bind(null,'activate')} label={item.active ? 'Deactivate account' : 'Activate account'}
              confirm={item.active ? 'Deactivate this account immediately?' : 'Activate this account?'} danger={item.active}>
              <input type="hidden" name="id" value={item.id}/><input type="hidden" name="active" value={String(!item.active)}/>
            </SubmitForm></div></div>}
          </div>
        </details>)}
      </section>
    </>}
  </>;
}
