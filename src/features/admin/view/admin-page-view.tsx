import Link from 'next/link';
import { adminAction } from '@/features/admin/controller/actions';
import { Check, Field, PageHead, Select, Status, TextArea, pick } from '@/shared/ui/fields';
import { SubmitForm } from '@/shared/ui/form';
import type { AdminUser } from '../model/users';
import { settings } from '../model/settings';
import type { referenceData } from '@/features/assets/model/assets';

import type { Option } from '@/features/assets/model/types';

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

export function AdminView({ user, selected, reference, users }: {
  user?: { id: string }; selected?: (typeof settings)[number];
  reference: Awaited<ReturnType<typeof referenceData>>; users: AdminUser[];
}) {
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
      <section className="card pad"><h2 className="mb-3">Add a Microsoft account</h2>
        <SubmitForm action={adminAction.bind(null,'invite')} label="Add account">
          <div className="form-grid"><Field label="Display name" name="name" required/><Field label="Work email" name="email" type="email" required/><Field label="Entra object ID" name="object_id" required/></div>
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
