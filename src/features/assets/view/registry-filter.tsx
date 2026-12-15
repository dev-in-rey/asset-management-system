import Link from 'next/link';
import type { Filters, Option } from '@/features/assets/model/types';
import { lifecycles, operationalStates } from '@/features/assets/model/validation';
import { Check, Field, Select, pick } from '@/shared/ui/fields';

export function RegistryFilter({ filters, departments, categories, locations, canFinance, canTechnical, reports = false, finance = false }:
  { filters: Filters; departments: Option[]; categories: Option[]; locations: Option[];
    canFinance: boolean; canTechnical: boolean; reports?: boolean; finance?: boolean }) {
  return <form className="card filter no-print"><div className="form-grid">
    {finance && <input type="hidden" name="type" value="financial"/>}
    {!finance && <Field label="Search assets" name="q"
      placeholder="Exact code or serial, or start of name" defaultValue={filters.q}/>}
    <Select label="Department" name="department" values={pick(departments,filters.department)} blank="All departments" defaultValue={filters.department}/>
    <Select label="Category" name="category" values={pick(categories,filters.category)} blank="All categories" defaultValue={filters.category}/>
    {!finance && <><Select label="Location" name="location" values={pick(locations,filters.location)} blank="All locations" defaultValue={filters.location}/>
      <Select label="Lifecycle" name="lifecycle" values={lifecycles} blank="All statuses" defaultValue={filters.lifecycle}/>
      <Select label="Record filter" name="attention" values={[{id:'available',name:'Available inventory'},
        {id:'maintenance',name:'Under maintenance'},{id:'incomplete',name:'Incomplete records'}]} blank="All records" defaultValue={filters.attention}/>
      {canTechnical && <Select label="Operational status" name="operational" values={operationalStates} blank="All operational statuses" defaultValue={filters.operational}/>}</>}
    {canFinance && <><Field label="Acquired from" type="date" name="acquiredFrom" defaultValue={filters.acquiredFrom}/>
      <Field label="Acquired through" type="date" name="acquiredTo" defaultValue={filters.acquiredTo}/></>}
    {!reports && <Check label="Include archived records" name="archived" value="yes" defaultChecked={filters.archived === 'yes'}/>}
    <div className="actions"><button className="btn btn-primary">Apply filters</button>
      <Link href={reports ? `/reports${finance ? '?type=financial' : ''}` : '/assets'} className="btn">Clear</Link></div>
  </div></form>;
}
