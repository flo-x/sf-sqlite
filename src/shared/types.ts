export interface TableColumn {
  name: string
  type: string
  notNull: boolean
  defaultValue: string | null
  primaryKey: boolean
}

export interface TableIndex {
  name: string
  unique: boolean
  columns: string[]
}

export interface TableInfo {
  name: string
  type: 'table' | 'view'
  columns: TableColumn[]
  indexes: TableIndex[]
}

export interface QueryResult {
  columns: string[]
  rows: unknown[][]
  durationMs: number
  error?: string
}

/** A column sort criterion used for server-side sorting in multi-page grids. */
export interface SortCriterion {
  colIdx: number
  dir: 'asc' | 'desc'
}

/**
 * A single page of query results used for server-side pagination.
 * `rows` contains only the current page; `totalCount` is the full result-set size.
 * When `sql` is non-empty the caller can request additional pages via db:query-page.
 * Note: when `truncatedByBytes` is set, `rows.length` can be less than the requested
 * page size — callers must advance pagination by `rows.length`, not a fixed page size,
 * or later rows in the same logical page will be silently skipped.
 */
export interface PagedQueryResult {
  columns: string[]
  rows: unknown[][]
  durationMs: number
  error?: string
  totalCount: number
  offset: number
  pageSize: number
  sql: string
  /** True when the page was cut short because its estimated in-memory size exceeded
   *  the fetch byte limit, even though more rows were available for this page. */
  truncatedByBytes?: boolean
}

export interface CsvPreview {
  filePath: string
  headers: string[]
  rows: string[][]
  totalLines: number
  /** Set to true when the file exceeds the preview size limit. No rows or headers are populated. */
  tooLarge?: true
}

export interface OrgInfo {
  instanceUrl: string
  username: string
  orgId: string
}

export interface CliOrg {
  username: string
  alias?: string
  orgId?: string
  instanceUrl?: string
  isDefaultOrg?: boolean
  isScratch?: boolean
  connectedStatus?: string
}

export interface CliDiagnosticStep {
  label: string
  /** true = step succeeded or is informational; false = step failed */
  ok: boolean
  detail: string
}

export interface CliOrgsResult {
  orgs: CliOrg[]
  diagnostics: CliDiagnosticStep[]
}

export interface SObjectSummary {
  name: string
  label: string
  labelPlural: string
  queryable: boolean
  updateable: boolean
  createable: boolean
  deletable: boolean
}

export interface FieldDescriptor {
  name: string
  label: string
  type: string
  length?: number
  precision?: number
  scale?: number
  nillable: boolean
  createable: boolean
  updateable: boolean
  externalId: boolean
  unique: boolean
  idLookup: boolean
  /** Populated for reference (lookup/master-detail) fields: the target object API names. */
  referenceTo?: string[]
  /** Relationship name used for the nested Ext-ID syntax (the `__r` form). */
  relationshipName?: string | null
}

/** A reverse lookup/master-detail: another object has a field pointing at this one. */
export interface ChildRelationshipDescriptor {
  /** SOQL parent→child relationship name (unnamed / non-queryable relationships are filtered out). */
  relationshipName: string
  /** API name of the object that holds the lookup field. */
  childSObject: string
  /** Field on the child object that references this object. */
  field: string
  cascadeDelete: boolean
  restrictedDelete: boolean
}

export interface DescribeResult {
  fields: FieldDescriptor[]
  childRelationships: ChildRelationshipDescriptor[]
}

export interface ExtractJob {
  id: number
  name: string
  sfObject: string
  fields: string[]
  customExpressions: string[]
  whereClause: string | null
  rowLimit: number | null
  destTable: string
  writeMode: 'replace' | 'append'
  soqlQuery: string | null  // when set the job runs this raw SOQL; structured fields are ignored
  additionalIndexes: string[]  // extra columns to index after the job runs
  comment: string | null
  createdAt: string
  updatedAt: string  // timestamp of the last edit
  /** Why this job can't run in its current configuration (computed when jobs are listed), or null if it is valid. */
  validationError: string | null
}

export type ExtractJobInput = Omit<ExtractJob, 'id' | 'createdAt' | 'updatedAt' | 'validationError'>

export interface RunHistoryEntry {
  id: number
  jobId: number
  startedAt: string
  finishedAt: string | null
  status: 'running' | 'success' | 'error' | 'cancelled'
  rowsLoaded: number | null
  durationMs: number | null
  errorMsg: string | null
  /** Job version (definition snapshot) this run executed, when known. */
  versionId: number | null
}

export interface FieldMapping {
  sqlCol: string
  sfField: string
  excluded: boolean
  /** When true, use the nested relationship-by-external-ID syntax instead of a direct SF record ID. */
  useExternalId?: boolean
  /** The `__r` relationship name (e.g. "Account"). Required when useExternalId is true. */
  relationshipName?: string
  /** The external-ID field on the related object (e.g. "AccountNumber"). Required when useExternalId is true. */
  externalIdFieldName?: string
}

export interface WritebackJob {
  id: number
  name: string
  sqlQuery: string
  sfObject: string
  operation: 'insert' | 'update' | 'upsert' | 'delete' | 'undelete'
  fieldMap: FieldMapping[]
  externalIdField: string | null
  batchSize: number | null
  threads: number | null
  distributionKey: string[] | null
  useBulkApi: boolean
  customHeaders: string | null
  comment: string | null
  createdAt: string
  updatedAt: string  // timestamp of the last edit
  /** Why this job can't run in its current configuration (computed when jobs are listed), or null if it is valid. */
  validationError: string | null
}

export type WritebackJobInput = Omit<WritebackJob, 'id' | 'createdAt' | 'updatedAt' | 'validationError'>

/** Response to an extract-job auto-save: the updated job, plus its validation result. */
export interface ExtractJobUpdateResult {
  job: ExtractJob
  valid: boolean
  error: string | null
}

/** Response to a writeback-job auto-save: the updated job, plus its validation result. */
export interface WritebackJobUpdateResult {
  job: WritebackJob
  valid: boolean
  error: string | null
}

export interface JobListEntry {
  /** Display label used to identify the job in the scripts API (e.g. "Account: extract"). */
  label: string
  type: 'extract' | 'writeback'
  /** Salesforce API object name (e.g. "Account"), or "SOQL" for raw-SOQL extract jobs. */
  sfObject: string
  /** Extract jobs only: target SQLite table name. */
  destTable?: string
  /** Writeback jobs only: DML operation. */
  operation?: 'insert' | 'update' | 'upsert' | 'delete' | 'undelete'
  /** Writeback jobs only: API used to push records. */
  api?: 'REST' | 'Bulk'
}

export interface WritebackRunEntry {
  id: number
  jobId: number
  startedAt: string
  finishedAt: string | null
  status: 'running' | 'success' | 'partial' | 'error' | 'cancelled'
  rowsSent: number | null
  rowsSucceeded: number | null
  rowsFailed: number | null
  durationMs: number | null
  errorMsg: string | null
  useBulkApi: boolean
  /** Job version (definition snapshot) this run executed, when known. */
  versionId: number | null
}

export type JobType = 'extract' | 'writeback'

/** Why a job version was recorded. */
/** `before-revert` is only kept for versions recorded before Revert was removed. */
export type JobVersionReason = 'run' | 'save' | 'quit' | 'before-restore' | 'before-revert' | 'before-change'

/** Snapshot of a job's editable definition at a point in time (see `ExtractJobInput` / `WritebackJobInput`). */
export interface JobVersion {
  id: number
  jobType: JobType
  jobId: number
  snapshot: Record<string, unknown>
  reason: JobVersionReason
  createdAt: string
  /** Number of runs that executed this version. */
  runCount: number
}

/** Result of restoring a version: the job with the version's configuration applied, plus its validation result. */
export type JobVersionRestoreResult =
  | { jobType: 'extract'; job: ExtractJob; valid: boolean; error: string | null }
  | { jobType: 'writeback'; job: WritebackJob; valid: boolean; error: string | null }

export interface SavedQuery {
  id: number
  name: string
  sqlText: string
  tabOrder: number
  viewState: string | null
  /** True while the query is open as a tab in the Query Editor. */
  isOpen: boolean
  createdAt: string
  updatedAt: string
}

export type SavedQueryInput = Omit<SavedQuery, 'id' | 'createdAt' | 'updatedAt'>

export interface JobProgress {
  runId: string
  type: 'extract' | 'writeback'
  fetched?: number
  total?: number
  succeeded?: number
  failed?: number
  rps?: number
  inFlight?: number
  rowStatuses?: Array<{ index: number; status: 'success' | 'error' | 'processing'; message?: string; id?: string }>
  /** Updated distinct error prefix list, emitted only when the set of prefixes changes. */
  distinctErrors?: Array<{ message: string; count: number }>
  // Bulk API 2.0 phases
  phase?: 'uploading' | 'processing' | 'downloading'
  bulkUploaded?: number
  jobState?: string
}

export interface JobResult {
  runId: string
  type: 'extract' | 'writeback'
  status: 'success' | 'partial' | 'error' | 'cancelled'
  rowsLoaded?: number
  rowsSucceeded?: number
  rowsFailed?: number
  errorMsg?: string
  /** Non-fatal warning to surface in the UI (e.g. partial exec-table write failure). */
  warnMsg?: string
  // Bulk API 2.0: SF field column names used in failed results
  columns?: string[]
}

export interface RecentDatabase {
  path: string
  name: string
  openedAt: string
}

export type ScriptLanguage = 'javascript'

export interface SavedScript {
  id: number
  name: string
  language: ScriptLanguage
  code: string
  viewState: string | null
  createdAt: string
  updatedAt: string
}

export type SavedScriptInput = Omit<SavedScript, 'id' | 'createdAt' | 'updatedAt' | 'viewState'> & { viewState?: string | null }

export interface ScriptLog {
  level: 'log' | 'warn' | 'error'
  args: string[]
  ts: number
}

export interface ScriptProgress {
  runId: string
  value: number        // 0–100 (percentage, or raw value when total is provided)
  total?: number       // if provided, value is a raw count and % = value/total*100
  label?: string       // optional text shown beside the bar
}

export interface ScriptRunResult {
  runId: string
  durationMs: number
  error?: string
}

export interface ScriptComplete {
  runId: string
  durationMs: number
  error?: string
}

export interface DatabaseWasteInfo {
  pageCount: number
  freelistCount: number
  pageSize: number
  wastedBytes: number
  wastedPct: number
}

/** Debug logging toggles, shared by the main-process logger, the preload
 *  bridge, and the Diagnostics tab in Settings — kept in one place so the
 *  three never drift out of sync with each other. */
export interface DebugFlags {
  /** Logs every SF CLI command: resolved path, args, stdout, stderr, errors. */
  sfCliExec: boolean
  /** Logs credential extraction in connectCliOrg: token length, instanceUrl, source. */
  sfCliAuth: boolean
  /** Logs the full OAuth 2.0 flow: callback server port, auth URL, callback
   *  params, token exchange result, and jsforce identity call. */
  oauthFlow: boolean
  /** Logs LLM execute_sql tool calls: query text, row/column counts, errors. */
  llmSql: boolean
  /** Logs LLM execute_ddl tool calls: statement, approval result, execution outcome. */
  llmDdl: boolean
  /** Logs LLM execute_javascript tool calls: code length, log lines, duration, errors. */
  llmJavascript: boolean
  /** Logs LLM get_editor_content / get_editor_selection tool calls: which view
   *  answered, content length, truncation, or timeout. */
  llmEditor: boolean
  /** Logs the SQL query for SQLite→SF jobs and the SOQL query for SF→SQLite jobs
   *  at the moment the job starts. */
  jobQueries: boolean
  /** Logs every SQL statement executed during a writeback job run, including
   *  the CREATE TABLE AS SELECT sent to the DB worker, plus a summary line for
   *  each batch read and batch update applied to the exec table. */
  wbSql: boolean
}

// ── Table-linked spreadsheets ───────────────────────────────────────────────

export type SheetKeyKind = 'pk' | 'column' | 'rowid'

export interface SpreadsheetSummary {
  id: number
  name: string
  tableName: string
  keyKind: SheetKeyKind
  keyColumn: string | null
  dirty: boolean
  createdAt: string
  updatedAt: string
}

export interface Spreadsheet extends SpreadsheetSummary {
  /** Univer workbook snapshot (JSON), or null for a never-opened spreadsheet. */
  workbookJson: string | null
  /** Identifiers that were present in the table at the last refresh/writeback. */
  syncedKeys: string[]
}

export interface SpreadsheetCreateInput {
  name: string
  tableName: string
  keyKind: SheetKeyKind
  keyColumn: string | null
}

export interface SpreadsheetUpdateInput {
  name?: string
  workbookJson?: string | null
  syncedKeys?: string[]
  dirty?: boolean
}

export interface SheetTableInfo {
  columns: { name: string; pk: number }[]
  rowCount: number
  /** The single-column primary key, if the table has exactly one. */
  pkColumn: string | null
}

export interface SheetKeySpec {
  kind: SheetKeyKind
  column: string | null
}

export interface SheetReadResult {
  /** Each row is [key, ...values for the requested columns]. */
  rows: unknown[][]
}

export interface SheetWritebackRow {
  /** Identifier from the sheet; null/'' when empty. */
  key: string | number | null
  values: unknown[]
}

export interface SheetWritebackOptions {
  deleteMissing: boolean
  dryRun: boolean
}

export interface SheetWritebackResult {
  created: number
  updated: number
  unchanged: number
  deleted: number
  skipped: number
  /** Aligned with the input rows: rowid of each inserted row for rowid-keyed sheets, else null. */
  newRowids: (number | null)[]
}
