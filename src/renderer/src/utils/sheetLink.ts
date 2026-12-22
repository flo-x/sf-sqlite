/**
 * Logic linking a Univer worksheet to a SQLite table.
 *
 * Layout of a linked worksheet:
 *   - Row 1 (index 0): column names. Column A is the row identifier.
 *   - Column A (index 0): row identifier of each table row.
 *   - Any column from B whose header exactly matches a table column is "linked":
 *     it is refreshed from, and written back to, the table.
 */
import type { SheetKeySpec, SheetKeyKind, SheetWritebackResult } from '../../../shared/types'

// ── Minimal structural types over Univer's facade ─────────────────────────────

export interface FilterLike {
  getRange(): { getRange(): { startRow: number; endRow: number; startColumn: number; endColumn: number } }
  getColumnFilterCriteria(column: number): unknown
  setColumnFilterCriteria(column: number, criteria: unknown): unknown
  getFilteredOutRows(): number[]
  remove(): boolean
}

export interface SheetRangeLike {
  createFilter?(): FilterLike | null
  getValues(): unknown[][]
  getFormulas(): string[][]
  getCellDataGrid(): ({ v?: unknown; f?: string; si?: string } | null | undefined)[][]
  setValues(value: unknown): unknown
  setBackground(color: string): unknown
  setFontWeight(weight: 'bold' | 'normal' | null): unknown
  setFontColor(color: string | null): unknown
}

export interface SheetLike {
  getFilter?(): FilterLike | null
  getRange(row: number, col: number, numRows?: number, numCols?: number): SheetRangeLike
  getLastRow(): number
  getLastColumn(): number
  getMaxRows(): number
  getMaxColumns(): number
  deleteRows(start: number, howMany: number): unknown
  setRowCount(n: number): unknown
  setColumnCount(n: number): unknown
  setColumnWidth(col: number, width: number): unknown
  setFrozenRows(n: number): unknown
  setFrozenColumns(n: number): unknown
}

export interface LinkSpec {
  tableName: string
  keyKind: SheetKeyKind
  keyColumn: string | null
}

export interface LinkedColumn {
  col: number
  name: string
}

export function keySpecOf(spec: LinkSpec): SheetKeySpec {
  return { kind: spec.keyKind, column: spec.keyKind === 'rowid' ? null : spec.keyColumn }
}

export function keyLabel(spec: LinkSpec): string {
  return spec.keyKind === 'rowid' ? 'rowid' : (spec.keyColumn ?? 'rowid')
}

// ── Styling (owned by the application, not the user) ──────────────────────────

const STYLE = {
  idHeaderBg: '#fde68a',
  idColBg: '#fef3c7',
  idColFg: '#78350f',
  linkedBg: '#bfdbfe',
  linkedFg: '#1e3a8a',
  unlinkedBg: '#e5e7eb',
  unlinkedFg: '#4b5563'
}

/** Re-applies header-row and identifier-column styles. Cheap: one command per range. */
export function applyStyles(sheet: SheetLike, linked: LinkedColumn[], lastRow: number, lastCol: number): void {
  const cols = Math.max(lastCol + 1, 2)
  const rows = Math.max(lastRow + 1, 2)

  const headerAll = sheet.getRange(0, 1, 1, cols - 1)
  headerAll.setBackground(STYLE.unlinkedBg)
  headerAll.setFontColor(STYLE.unlinkedFg)
  headerAll.setFontWeight('bold')
  for (const lc of linked) {
    const r = sheet.getRange(0, lc.col, 1, 1)
    r.setBackground(STYLE.linkedBg)
    r.setFontColor(STYLE.linkedFg)
  }

  const idCol = sheet.getRange(1, 0, rows - 1, 1)
  idCol.setBackground(STYLE.idColBg)
  idCol.setFontColor(STYLE.idColFg)
  idCol.setFontWeight('bold')

  const corner = sheet.getRange(0, 0, 1, 1)
  corner.setBackground(STYLE.idHeaderBg)
  corner.setFontColor(STYLE.idColFg)
  corner.setFontWeight('bold')
}

// ── Reading the grid ──────────────────────────────────────────────────────────

export interface Grid {
  rows: number
  cols: number
  values: unknown[][]
  formulas: string[][]
}

export function readGrid(sheet: SheetLike): Grid {
  const rows = Math.max(sheet.getLastRow() + 1, 1)
  const cols = Math.max(sheet.getLastColumn() + 1, 1)
  // One pass over the cell data gives both values and formulas (calling
  // getValues() and getFormulas() separately walks the whole grid twice).
  const cells = sheet.getRange(0, 0, rows, cols).getCellDataGrid()
  const values: unknown[][] = new Array(rows)
  const formulas: string[][] = new Array(rows)
  for (let r = 0; r < rows; r++) {
    const row = cells[r] ?? []
    const vr: unknown[] = new Array(cols)
    const fr: string[] = new Array(cols)
    for (let c = 0; c < cols; c++) {
      const cell = row[c]
      vr[c] = cell ? (cell.v ?? null) : null
      fr[c] = cell ? (cell.f ? cell.f : cell.si ? '=' : '') : ''
    }
    values[r] = vr
    formulas[r] = fr
  }
  return { rows, cols, values, formulas }
}

/** Cheap read of just the header row, plus the last used row. */
export function readHeader(sheet: SheetLike): { header: unknown[]; lastRow: number; lastCol: number } {
  const lastCol = Math.max(sheet.getLastColumn(), 0)
  const header = sheet.getRange(0, 0, 1, lastCol + 1).getValues()[0] ?? []
  return { header, lastRow: Math.max(sheet.getLastRow(), 0), lastCol }
}

/** Normalises an identifier cell: null when empty, otherwise its string form. */
export function keyOf(v: unknown): string | null {
  if (v === null || v === undefined) {
    return null
  }
  const s = String(v).trim()
  return s === '' ? null : s
}

export function computeLinkedColumns(header: unknown[], tableColumns: string[], spec: LinkSpec): LinkedColumn[] {
  const known = new Set(tableColumns)
  const seen = new Set<string>()
  const out: LinkedColumn[] = []
  for (let c = 1; c < header.length; c++) {
    const raw = header[c]
    if (raw === null || raw === undefined) {
      continue
    }
    const name = String(raw)
    if (!known.has(name) || seen.has(name)) {
      continue
    }
    if (spec.keyKind !== 'rowid' && name === spec.keyColumn) {
      continue
    }
    seen.add(name)
    out.push({ col: c, name })
  }
  return out
}

// ── Cell data helpers ─────────────────────────────────────────────────────────

interface CellData {
  v: string | number | boolean
  t?: number
}

// Univer CellValueType: STRING = 1, NUMBER = 2, BOOLEAN = 3
function cellFor(v: unknown): CellData {
  if (v === null || v === undefined) {
    return { v: '' }
  }
  if (typeof v === 'number') {
    return { v, t: 2 }
  }
  if (typeof v === 'boolean') {
    return { v, t: 3 }
  }
  if (typeof v === 'object') {
    return { v: '[binary]', t: 1 }
  }
  return { v: String(v), t: 1 }
}

/** Empty and null are the same; otherwise compare by text. */
function sameCellValue(a: unknown, b: unknown): boolean {
  const x = a === undefined || a === '' ? null : a
  const y = b === undefined || b === '' ? null : b
  if (x === null || y === null) {
    return x === y
  }
  return String(x) === String(y)
}

type Matrix = Record<number, Record<number, CellData>>

function putMatrix(sheet: SheetLike, matrix: Matrix): void {
  const rowKeys = Object.keys(matrix).map(Number)
  if (rowKeys.length === 0) {
    return
  }
  let minC = Number.MAX_SAFE_INTEGER
  let maxC = 0
  for (const r of rowKeys) {
    for (const c of Object.keys(matrix[r]).map(Number)) {
      minC = Math.min(minC, c)
      maxC = Math.max(maxC, c)
    }
  }
  // Not Math.min(...rowKeys): spreading hundreds of thousands of values as
  // arguments overflows the call stack.
  let minR = Number.MAX_SAFE_INTEGER
  let maxR = 0
  for (const r of rowKeys) {
    minR = Math.min(minR, r)
    maxR = Math.max(maxR, r)
  }
  sheet.getRange(minR, minC, maxR - minR + 1, maxC - minC + 1).setValues(matrix)
}

function ensureRows(sheet: SheetLike, needed: number): void {
  // Grow to the rows needed (the header counts as one) plus two empty rows.
  const target = needed + 2
  if (sheet.getMaxRows() < target) {
    sheet.setRowCount(target)
  }
}

// ── Initial workbook ──────────────────────────────────────────────────────────

/** Snapshot of an empty linked workbook: header row and a frozen first row/column. */
export function buildInitialSnapshot(spec: LinkSpec, tableColumns: string[], unitId: string): Record<string, unknown> {
  const names = tableColumns.filter((c) => spec.keyKind === 'rowid' || c !== spec.keyColumn)
  const header: Record<number, CellData> = { 0: { v: keyLabel(spec), t: 1 } }
  names.forEach((n, i) => {
    header[i + 1] = { v: n, t: 1 }
  })
  return {
    id: unitId,
    name: spec.tableName,
    appVersion: '0.25.1',
    locale: 'enUS',
    styles: {},
    sheetOrder: ['sheet1'],
    sheets: {
      sheet1: {
        id: 'sheet1',
        name: 'Sheet1',
        rowCount: 3,
        // Identifier column, one column per table column and two empty columns.
        columnCount: names.length + 3,
        cellData: { 0: header },
        freeze: { xSplit: 1, ySplit: 1, startRow: 1, startColumn: 1 }
      }
    }
  }
}

// ── Refresh ───────────────────────────────────────────────────────────────────

export interface RefreshResult {
  syncedKeys: string[]
  linked: LinkedColumn[]
  rowsAdded: number
  rowsRemoved: number
}

export async function refreshSheet(
  sheet: SheetLike,
  spec: LinkSpec,
  tableColumns: string[],
  syncedKeys: string[],
  rowLimit: number
): Promise<RefreshResult> {
  let grid = readGrid(sheet)
  const linked = computeLinkedColumns(grid.values[0] ?? [], tableColumns, spec)
  const read = await window.api.sheetRead(
    spec.tableName,
    keySpecOf(spec),
    linked.map((l) => l.name)
  )
  if (read.rows.length > rowLimit) {
    throw new Error(
      `The table has ${read.rows.length.toLocaleString()} rows, over the limit of ${rowLimit.toLocaleString()}. ` +
        'The limit can be changed in Settings.'
    )
  }
  const tableMap = new Map<string, unknown[]>()
  const rawKeys = new Map<string, unknown>()
  for (const r of read.rows) {
    tableMap.set(String(r[0]), r.slice(1))
    rawKeys.set(String(r[0]), r[0])
  }
  const synced = new Set(syncedKeys)

  // 1. Remove rows whose identifier was synced but no longer exists in the table.
  //    Univer adjusts formula references (references to removed rows become #REF!).
  const toDelete: number[] = []
  for (let r = 1; r < grid.rows; r++) {
    const k = keyOf(grid.values[r]?.[0])
    if (k !== null && synced.has(k) && !tableMap.has(k)) {
      toDelete.push(r)
    }
  }
  const groups: { start: number; count: number }[] = []
  for (const r of toDelete) {
    const last = groups[groups.length - 1]
    if (last && last.start + last.count === r) {
      last.count++
    } else {
      groups.push({ start: r, count: 1 })
    }
  }
  for (let i = groups.length - 1; i >= 0; i--) {
    sheet.deleteRows(groups[i].start, groups[i].count)
  }
  if (groups.length) {
    grid = readGrid(sheet)
  }

  // 2. Update linked cells that hold no formula.
  const matrix: Matrix = {}
  const present = new Set<string>()
  for (let r = 1; r < grid.rows; r++) {
    const k = keyOf(grid.values[r]?.[0])
    if (k === null) {
      continue
    }
    present.add(k)
    const vals = tableMap.get(k)
    if (!vals) {
      continue
    }
    linked.forEach((lc, i) => {
      if (!grid.formulas[r]?.[lc.col] && !sameCellValue(grid.values[r]?.[lc.col], vals[i])) {
        ;(matrix[r] ??= {})[lc.col] = cellFor(vals[i])
      }
    })
  }

  // 3. Append table rows that are not in the sheet.
  let next = Math.max(grid.rows, 1)
  const toAdd = [...tableMap.keys()].filter((k) => !present.has(k))
  ensureRows(sheet, next + toAdd.length)
  for (const k of toAdd) {
    const vals = tableMap.get(k) as unknown[]
    const row: Record<number, CellData> = { 0: cellFor(rawKeys.get(k)) }
    linked.forEach((lc, i) => {
      row[lc.col] = cellFor(vals[i])
    })
    matrix[next] = row
    next++
  }
  putMatrix(sheet, matrix)

  return {
    syncedKeys: [...tableMap.keys()],
    linked,
    rowsAdded: toAdd.length,
    rowsRemoved: toDelete.length
  }
}

// ── Write back ────────────────────────────────────────────────────────────────

export interface WritebackPlan {
  linked: LinkedColumn[]
  rows: { key: string | number | null; values: unknown[]; sheetRow: number }[]
}

/** Collects the sheet content to write back. Throws on duplicate identifiers. */
export function collectWriteback(sheet: SheetLike, spec: LinkSpec, tableColumns: string[]): WritebackPlan {
  const grid = readGrid(sheet)
  const linked = computeLinkedColumns(grid.values[0] ?? [], tableColumns, spec)
  const rows: WritebackPlan['rows'] = []
  const seen = new Map<string, number>()
  for (let r = 1; r < grid.rows; r++) {
    const rowVals = grid.values[r] ?? []
    const rawKey = rowVals[0]
    const k = keyOf(rawKey)
    const values = linked.map((lc) => rowVals[lc.col] ?? null)
    const hasContent = values.some((v) => v !== null && v !== undefined && v !== '')
    if (k === null && !hasContent) {
      continue
    }
    if (k !== null) {
      const prev = seen.get(k)
      if (prev !== undefined) {
        throw new Error(`Duplicate identifier "${k}" in rows ${prev + 1} and ${r + 1}. Fix it before writing back.`)
      }
      seen.set(k, r)
    }
    rows.push({ key: k === null ? null : (rawKey as string | number), values, sheetRow: r })
  }
  return { linked, rows }
}

export async function runWriteback(
  spec: LinkSpec,
  plan: WritebackPlan,
  syncedKeys: string[],
  deleteMissing: boolean,
  dryRun: boolean
): Promise<SheetWritebackResult> {
  return window.api.sheetWriteback(
    spec.tableName,
    keySpecOf(spec),
    plan.linked.map((l) => l.name),
    plan.rows.map((r) => ({ key: r.key, values: r.values.map((v) => v ?? null) })),
    // `syncedKeys` usually comes from a Vue reactive object; a Proxy can't be
    // structured-cloned over IPC, so pass a plain copy.
    Array.from(syncedKeys),
    { deleteMissing, dryRun }
  )
}

/** After a real writeback: fill the rowids of inserted rows into column A. */
export function fillNewRowids(sheet: SheetLike, plan: WritebackPlan, result: SheetWritebackResult): void {
  const matrix: Matrix = {}
  result.newRowids.forEach((rowid, i) => {
    if (rowid !== null) {
      matrix[plan.rows[i].sheetRow] = { 0: cellFor(rowid) }
    }
  })
  putMatrix(sheet, matrix)
}

export async function readTableKeys(spec: LinkSpec): Promise<string[]> {
  const res = await window.api.sheetRead(spec.tableName, keySpecOf(spec), [])
  return res.rows.map((r) => String(r[0]))
}

// ── New spreadsheet, built directly from the table ───────────────────────────

const MAX_FIT_CHARS = 80
const MIN_FIT_PX = 60
const PX_PER_CHAR = 7
const CELL_PADDING_PX = 18

export interface PopulatedSnapshot {
  snapshot: Record<string, unknown>
  syncedKeys: string[]
  rowCount: number
}

/**
 * Builds the workbook of a brand-new spreadsheet with the table data already
 * in its cell data, and column widths fitted to the content (about 80
 * characters at most). Loading the data as part of the snapshot is much faster
 * than writing it cell range by cell range through Univer's command system,
 * which records undo information and recalculates as it goes.
 */
export async function buildPopulatedSnapshot(
  spec: LinkSpec,
  tableColumns: string[],
  rowLimit: number,
  unitId: string
): Promise<PopulatedSnapshot> {
  const names = tableColumns.filter((c) => spec.keyKind === 'rowid' || c !== spec.keyColumn)
  const read = await window.api.sheetRead(spec.tableName, keySpecOf(spec), names)
  if (read.rows.length > rowLimit) {
    throw new Error(
      `The table has ${read.rows.length.toLocaleString()} rows, over the limit of ${rowLimit.toLocaleString()}. ` +
        'The limit can be changed in Settings.'
    )
  }

  const cols = names.length + 1
  const longest: number[] = new Array(cols).fill(0)
  const note = (c: number, v: unknown, extra = 0): void => {
    if (v === null || v === undefined || v === '' || longest[c] >= MAX_FIT_CHARS) {
      return
    }
    const len = String(v).split('\n')[0].length + extra
    if (len > longest[c]) {
      longest[c] = len
    }
  }

  const header: Record<number, CellData> = { 0: { v: keyLabel(spec), t: 1 } }
  note(0, keyLabel(spec), 2)
  names.forEach((n, i) => {
    header[i + 1] = { v: n, t: 1 }
    note(i + 1, n, 2)
  })

  const cellData: Record<number, Record<number, CellData>> = { 0: header }
  const syncedKeys: string[] = new Array(read.rows.length)
  for (let i = 0; i < read.rows.length; i++) {
    const src = read.rows[i]
    const row: Record<number, CellData> = {}
    for (let c = 0; c < cols; c++) {
      row[c] = cellFor(src[c])
      note(c, src[c])
    }
    cellData[i + 1] = row
    syncedKeys[i] = String(src[0])
  }

  const columnData: Record<number, { w: number }> = {}
  longest.forEach((len, c) => {
    if (len > 0) {
      const chars = Math.min(len, MAX_FIT_CHARS)
      columnData[c] = { w: Math.max(MIN_FIT_PX, chars * PX_PER_CHAR + CELL_PADDING_PX) }
    }
  })

  // Header + data rows, plus two empty rows; identifier + data columns, plus two empty columns.
  const rowCount = read.rows.length + 3
  return {
    syncedKeys,
    rowCount,
    snapshot: {
      id: unitId,
      name: spec.tableName,
      appVersion: '0.25.1',
      locale: 'enUS',
      styles: {},
      sheetOrder: ['sheet1'],
      sheets: {
        sheet1: {
          id: 'sheet1',
          name: 'Sheet1',
          rowCount,
          columnCount: cols + 2,
          cellData,
          columnData,
          freeze: { xSplit: 1, ySplit: 1, startRow: 1, startColumn: 1 }
        }
      }
    }
  }
}

// ── Filters ───────────────────────────────────────────────────────────────────

/** Number of data rows currently hidden by the sheet's filter. */
export function filteredOutRowCount(sheet: SheetLike): number {
  try {
    return sheet.getFilter?.()?.getFilteredOutRows().length ?? 0
  } catch {
    return 0
  }
}

/**
 * Rows appended below an existing filter range are not covered by it. Extends
 * the range down to the last used row, keeping the column criteria. Univer has
 * no "resize filter" call, so the filter is removed and created again.
 */
export function extendFilterToLastRow(sheet: SheetLike): void {
  const filter = sheet.getFilter?.()
  if (!filter) {
    return
  }
  const r = filter.getRange().getRange()
  const lastRow = sheet.getLastRow()
  if (r.endRow >= lastRow) {
    return
  }
  const criteria: { col: number; value: unknown }[] = []
  for (let c = r.startColumn; c <= r.endColumn; c++) {
    const value = filter.getColumnFilterCriteria(c)
    if (value) {
      criteria.push({ col: c, value })
    }
  }
  filter.remove()
  const created = sheet
    .getRange(r.startRow, r.startColumn, lastRow - r.startRow + 1, r.endColumn - r.startColumn + 1)
    .createFilter?.()
  if (created) {
    for (const { col, value } of criteria) {
      created.setColumnFilterCriteria(col, value)
    }
  }
}
