import { Shell } from '@/components/shell';
import { Dashboard } from '@/components/dashboard';
import type { AssetRow } from '@/modules/assets';

const samples = [
  ['IT-02481','Latitude 5450','Laptop','Operations','HQ · 3rd floor','deployed','working'],
  ['IT-02463','ThinkCentre M90q','Desktop','Finance','HQ · 2nd floor','inventory','working'],
  ['IT-02419','UltraSharp U2724D','Monitor','Technical Support','IT stockroom','inventory','working'],
  ['IT-02387','LaserJet Pro M404','Printer','Administration','HQ · 1st floor','deployed','degraded'],
  ['IT-02341','Aruba 6100','Network equipment','Technical Support','Server room','deployed','working'],
  ['IT-02295','EliteBook 840','Laptop','Operations','HQ · 3rd floor','retired','out_of_service'],
];
const recent: AssetRow[] = samples.map(([code,name,category,department,location,lifecycle,operational_status],index) => ({
  id: code,code,name,category,department,location,lifecycle,operational_status,employee: null,serial: null,
  archived_at: null,incomplete: index === 2,maintenance: index === 3,
}));

export default function Setup() {
  return <Shell name="Read-only preview" preview current="/setup">
    <Dashboard sample recent={recent} metrics={{ total: 1284, deployed: 931, available: 242, inventory: 252,
      registered: 22, maintenance: 38, retired: 49, disposed: 30, incomplete: 21, reconciliation: 12 }}
      departments={[{ label: 'Operations',total: 443 },{ label: 'Finance',total: 267 },{ label: 'Technical Support',total: 246 },
        { label: 'Administration',total: 181 },{ label: 'Human Resources',total: 147 }]}/>
  </Shell>;
}
