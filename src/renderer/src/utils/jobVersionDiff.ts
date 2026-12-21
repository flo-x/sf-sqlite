import type { JobType } from '../../../shared/types'

/** One field that differs between the current job definition and a stored version. */
export interface JobDiffRow {
  label: string
  kind: 'text' | 'block' | 'list'
  /** text / block: value in the current definition. */
  current?: string
  /** text / block: value in the version (what a restore would apply). */
  version?: string
  /** list: items a restore would add. */
  added?: string[]
  /** list: items a restore would remove. */
  removed?: string[]
  /** list: same items, different order. */
  reordered?: boolean
}

interface FieldSpec {
  key: string
  label: string
  kind: 'text' | 'block' | 'list'
}

const EXTRACT_SPECS: FieldSpec[] = [
  { key: 'name', label: 'Name suffix', kind: 'text' },
  { key: 'comment', label: 'Comment', kind: 'block' },
  { key: 'sfObject', label: 'Salesforce object', kind: 'text' },
  { key: 'fields', label: 'Fields', kind: 'list' },
  { key: 'customExpressions', label: 'Custom expressions', kind: 'list' },
  { key: 'whereClause', label: 'WHERE clause', kind: 'block' },
  { key: 'rowLimit', label: 'Row limit', kind: 'text' },
  { key: 'destTable', label: 'Destination table', kind: 'text' },
  { key: 'writeMode', label: 'Write mode', kind: 'text' },
  { key: 'soqlQuery', label: 'SOQL query', kind: 'block' },
  { key: 'additionalIndexes', label: 'Additional indexes', kind: 'list' }
]

const WRITEBACK_SPECS: FieldSpec[] = [
  { key: 'name', label: 'Name', kind: 'text' },
  { key: 'comment', label: 'Comment', kind: 'block' },
  { key: 'sqlQuery', label: 'SQL query', kind: 'block' },
  { key: 'sfObject', label: 'Salesforce object', kind: 'text' },
  { key: 'operation', label: 'Operation', kind: 'text' },
  { key: 'fieldMap', label: 'Field mapping', kind: 'list' },
  { key: 'externalIdField', label: 'External ID field', kind: 'text' },
  { key: 'batchSize', label: 'Batch size', kind: 'text' },
  { key: 'threads', label: 'Threads', kind: 'text' },
  { key: 'distributionKey', label: 'Distribution key', kind: 'list' },
  { key: 'useBulkApi', label: 'Use Bulk API', kind: 'text' },
  { key: 'customHeaders', label: 'Custom headers', kind: 'block' }
]

const EMPTY = '(empty)'

function scalarToString(v: unknown): string {
  if (v === null || v === undefined || v === '') {
    return ''
  }
  if (typeof v === 'boolean') {
    return v ? 'yes' : 'no'
  }
  return String(v)
}

function listItemToString(item: unknown): string {
  if (item !== null && typeof item === 'object') {
    const m = item as Record<string, unknown>
    // Field-mapping entry
    if ('sqlCol' in m) {
      const target = m.excluded ? '(excluded)' : (m.sfField ? String(m.sfField) : '(unmapped)')
      const extra = m.useExternalId ? ` via ${String(m.relationshipName ?? '')}.${String(m.externalIdFieldName ?? '')}` : ''
      return `${String(m.sqlCol)} → ${target}${extra}`
    }
    return JSON.stringify(item)
  }
  return String(item)
}

function toList(v: unknown): string[] {
  return Array.isArray(v) ? v.map(listItemToString) : []
}

/**
 * Compares a job's current definition with a stored version. Rows describe what
 * restoring the version would change (current → version).
 */
export function diffJobDefinitions(
  type: JobType,
  current: Record<string, unknown>,
  version: Record<string, unknown>
): JobDiffRow[] {
  const specs = type === 'extract' ? EXTRACT_SPECS : WRITEBACK_SPECS
  const rows: JobDiffRow[] = []
  for (const spec of specs) {
    if (spec.kind === 'list') {
      const cur = toList(current[spec.key])
      const ver = toList(version[spec.key])
      const curSet = new Set(cur)
      const verSet = new Set(ver)
      const removed = cur.filter((x) => !verSet.has(x))
      const added = ver.filter((x) => !curSet.has(x))
      const reordered = removed.length === 0 && added.length === 0 && cur.join('\u0000') !== ver.join('\u0000')
      if (removed.length > 0 || added.length > 0 || reordered) {
        rows.push({ label: spec.label, kind: 'list', added, removed, reordered })
      }
      continue
    }
    const cur = scalarToString(current[spec.key])
    const ver = scalarToString(version[spec.key])
    if (cur !== ver) {
      rows.push({ label: spec.label, kind: spec.kind, current: cur || EMPTY, version: ver || EMPTY })
    }
  }
  return rows
}
