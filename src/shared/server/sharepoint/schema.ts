type Kind = 'text' | 'guid' | 'note' | 'json' | 'number' | 'boolean' | 'choice' | 'date' | 'instant' | 'minor';
type Column = { name: string; displayName: string; kind: Kind; required: boolean; indexed: boolean; unique: boolean;
  defaultValue?: string; choices?: string[] };
type Spec = { urlName: string; displayName: string; site: 'core' | 'finance'; kind: 'list' | 'library'; columns: Column[] };

const kinds: Record<string, Kind> = {
  t: 'text', g: 'guid', m: 'note', j: 'json', n: 'number', b: 'boolean', c: 'choice',
  d: 'date', z: 'instant', p: 'minor',
};
const vocabulary: Record<string, string[]> = {
  location: ['building', 'floor', 'room'],
  role: ['admin', 'accounting', 'technical', 'viewer', 'financial_read', 'export'],
  lifecycle: ['registered', 'inventory', 'deployed', 'retired', 'disposed'],
  condition: ['new', 'good', 'fair', 'poor', 'unserviceable'],
  operational: ['unknown', 'working', 'degraded', 'out_of_service'],
  reservation: ['reserved', 'published'],
  finance: ['pending', 'recorded', 'disposed', 'not_applicable'],
  movement: ['stock', 'deploy', 'assign', 'transfer', 'return'],
  maintenance: ['maintenance', 'repair'],
  source: ['accounting', 'technical'],
  batch: ['uploaded', 'parsing', 'review', 'approved', 'queued', 'complete', 'failed'],
  classification: ['matched', 'accounting_only', 'technical_only', 'duplicate', 'conflict', 'missing_identifier', 'invalid'],
  decision: ['review', 'apply', 'create', 'skip', 'defer'],
  row: ['pending', 'applied', 'skipped', 'failed', 'deferred'],
  domain: ['shared', 'finance', 'technical', 'admin', 'imports'],
  operation: ['command', 'import', 'report', 'control'],
  step: ['prepared', 'queued', 'running', 'committed', 'complete', 'failed', 'repair'],
  document: ['source', 'mapping', 'payload', 'report', 'evidence'],
  scan: ['pending', 'clean', 'infected', 'failed'],
};

function columns(definition: string): Column[] {
  return (definition.trim() + ' LegacyMetadata:j').split(/\s+/).map((entry) => {
    const match = /^([A-Z][A-Za-z0-9]*):([a-z])([!ui]*)(?:~([a-z]+))?(?:=(.*))?$/.exec(entry);
    if (!match || !kinds[match[2]]) throw new Error(`Invalid SharePoint column specification ${entry}`);
    const [, name, type, flags, choice, defaultValue] = match;
    if (type === 'c' && !vocabulary[choice]) throw new Error(`Missing SharePoint choice vocabulary for ${name}`);
    return {
      name,
      displayName: name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/\b(Id|Guid|Json|Iso|Utc)\b/g, (word) => word.toUpperCase()),
      kind: kinds[type], required: flags.includes('!'), indexed: /[iu]/.test(flags), unique: flags.includes('u'),
      ...(choice ? { choices: vocabulary[choice] } : {}), ...(defaultValue !== undefined ? { defaultValue } : {}),
    };
  });
}

function resource(urlName: string, displayName: string, site: Spec['site'], definition: string, kind: Spec['kind'] = 'list'): Spec {
  return { urlName, displayName, site, kind, columns: columns(definition) };
}

const references = 'Code:t!u Name:t! Active:b!=true';
const importRows = `RowGuid:g!u BatchRowKey:t!u BatchPageKey:t!i BatchRevisionKey:t!i BatchGuid:gi Fingerprint:t!i RowNumber:n! RawValues:j NormalizedValues:j CurrentValues:j Candidates:j ApplyPlan:j
  PayloadDocumentId:t Classification:c!~classification Decision:c!~decision=review State:c!~row=pending Note:m AssetGuid:gi
  AssetVersion:n FieldVersion:n IssueGuid:g IssueKind:t Resolution:m ResolvedByGuid:g ResolvedAt:z`;
const audit = `EventGuid:g!u EventKey:t!u AssetGuid:gi HistoryBucket:ti TimeBucket:t!i ActorGuid:g ActorRoles:j!
  DepartmentGuid:g Domain:c!~domain Action:t! TargetGuid:g BeforeValues:j AfterValues:j PayloadDocumentId:t
  RequestId:t OperationGuid:g OccurredAt:z!`;
const library = `DocumentGuid:g!u Kind:c!~document BatchGuid:gi AssetGuid:gi OperationGuid:gi
  Digest:t ScanState:c!~scan=pending OriginalFilename:t ExpiresAt:z`;

export const sharePointSchema = [
  resource('Departments','Departments','core',`DepartmentGuid:g!u ${references}`),
  resource('Employees','Employees','core',`EmployeeGuid:g!u DepartmentGuid:g!i ${references}`),
  resource('Locations','Locations','core',`LocationGuid:g!u Kind:c!~location ParentGuid:g ${references}`),
  resource('EquipmentCategories','Equipment Categories','core',`CategoryGuid:g!u SpecificationSchema:j!={} ${references}`),
  resource('Suppliers','Suppliers','finance',`SupplierGuid:g!u ${references}`),
  resource('Users','ITAMS Users','core','UserGuid:g!u EntraIdentityKey:t!u DisplayName:t! Email:t! Active:b!=false'),
  resource('AccessGrants','Access Grants','core','GrantKey:t!u UserGuid:g!i Role:c!~role DepartmentGuid:g GrantedByGuid:g! GrantedAt:z! Active:b!=true'),
  resource('Assets','Assets','core',`AssetGuid:g!u AssetName:t! NameSearch:t!i CategoryGuid:g!i DepartmentGuid:g!i Brand:t Model:t
    SerialNumber:t SerialSearch:ti Description:m Lifecycle:c!~lifecycle=registered CurrentCodeNorm:t CurrentAssignmentGuid:g
    CurrentEmployeeGuid:gi CurrentLocationGuid:gi OperationalSummary:c~operational ConditionSummary:c~condition Incomplete:b!=true OpenMaintenance:b!=false
    Unavailable:b!=false QueryBucket:t!i DepartmentBucket:t!i DomainVersion:n!=1 PendingOperationGuid:g LastOperationGuid:g
    CreatedByGuid:g! ArchivedAt:z ArchivedByGuid:g ArchiveReason:m CanonicalAssetGuid:g`),
  resource('AssetCodes','Asset Codes','core',`NormalizedCode:t!u DisplayCode:t! AssetGuid:g!i IssuedAt:z! ReplacedAt:z
    ReservationStatus:c!~reservation=reserved OperationGuid:g LastOperationGuid:g`),
  resource('AssetFinance','Asset Financial Details','finance',`AssetGuid:g!u PurchasePriceMinor:p CurrencyCode:t AcquisitionDateIso:di
    SupplierGuid:g PurchaseOrder:t Invoice:t Classification:t UsefulLifeMonths:n SalvageValueMinor:p InServiceDateIso:d
    Status:c!~finance=pending DisposalPostingDateIso:d DisposalPostingReference:t DisposalProceedsMinor:p
    DisposalCurrencyCode:t DisposalActorGuid:g DomainVersion:n!=1 LastOperationGuid:g`),
  resource('FinancialBalances','Financial Balances','finance',`BalanceKey:t!u AssetGuid:g!i AsOfDateIso:d! Revision:n!=1 CurrencyCode:t!
    AnnualDepreciationMinor:p AccumulatedDepreciationMinor:p NetBookValueMinor:p SourceRowGuid:g ApprovedByGuid:g!
    ApprovedAt:z! OperationGuid:g LastOperationGuid:g`),
  resource('AssetTechnical','Asset Technical Details','core',`AssetGuid:g!u Condition:c~condition OperationalStatus:c!~operational=unknown
    Specifications:j!={} WarrantyStartIso:d WarrantyExpiresIso:d WarrantyProvider:t Remarks:m DomainVersion:n!=1 LastOperationGuid:g`),
  resource('Assignments','Asset Assignments','core',`AssignmentGuid:g!u AssetGuid:g!i HistoryBucket:t!i DepartmentGuid:g!
    EmployeeGuid:g LocationGuid:g! StartedAt:z! EndedAt:z Movement:c!~movement Reason:m ActorGuid:g! OpeningOperationGuid:g ClosingOperationGuid:g LastOperationGuid:g`),
  resource('Maintenance','Asset Maintenance','core',`MaintenanceGuid:g!u AssetGuid:g!i HistoryBucket:t!i Kind:c!~maintenance
    OpenedOnIso:d! ClosedOnIso:d Description:m! Outcome:m Unavailable:b!=false OpenedByGuid:g! ClosedByGuid:g LastOperationGuid:g`),
  resource('PhysicalDisposal','Asset Physical Disposal','core',`AssetGuid:g!u PhysicalDateIso:d! Method:t!
    EvidenceReference:t PhysicalActorGuid:g! LastOperationGuid:g`),
  resource('TechnicalImportFingerprints','Technical Import Fingerprints','core','FingerprintKey:t!u RowGuid:g! State:c!~step'),
  resource('FinanceImportFingerprints','Finance Import Fingerprints','finance','FingerprintKey:t!u RowGuid:g! State:c!~step'),
  resource('ImportBatches','Import History','core',`BatchGuid:g!u Source:c!i~source FileDigest:t!i ByteSize:n! SourceDocumentId:t! OriginalFilename:t! SheetName:t Headers:j Mapping:j
    Revision:n!=0 PreviewKey:g State:c!i~batch=uploaded Counts:j!={} PublicError:t UploadedByGuid:g! ApprovedByGuid:g ConfirmedByGuid:g
    LeaseOwner:g LeaseUntil:z CursorRow:n Attempts:n ScanState:c!~scan=pending`),
  resource('TechnicalImportRows','Technical Import Rows','core', importRows),
  resource('FinanceImportRows','Finance Import Rows','finance', importRows),
  resource('AuditEvents','Audit Logs','core', audit),
  resource('FinanceAuditEvents','Finance Audit Logs','finance', audit),
  resource('CoreCommandPlans','Core Command Plans','core','OperationGuid:g!u Plan:j!'),
  resource('FinanceCommandPlans','Finance Command Plans','finance','OperationGuid:g!u Plan:j!'),
  resource('Operations','Operations','core',`OperationGuid:g!u OperationKey:t!u Kind:c!~operation State:c!~step=prepared
    QueueBucket:ti AssetGuid:gi BatchGuid:g ActorGuid:g SourceRole:c~role ScopeEpoch:n ExpectedVersion:n Step:n!=0
    Attempts:n!=0 LeaseOwner:t LeaseUntil:z NextAttemptAt:z PayloadDigest:t PayloadDocumentId:t ResultDocumentId:t SafeError:t CompletedAt:z`),
  resource('ITAMSCoreDocuments','ITAMS Core Documents','core', library,'library'),
  resource('ITAMSFinanceDocuments','ITAMS Finance Documents','finance', library,'library'),
] as const;

export function getResource(name: string) {
  const spec = sharePointSchema.find((entry) => entry.urlName === name);
  if (!spec) throw new Error('Unknown ITAMS SharePoint resource');
  return spec;
}
