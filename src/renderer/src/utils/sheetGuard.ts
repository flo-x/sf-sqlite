/**
 * Rules keeping the application-owned parts of a linked worksheet intact:
 * the header row (row 1), the identifier column (column A) and the frozen panes.
 */
import type { SheetKeyKind } from '../../../shared/types'

export interface SheetRange {
  startRow: number
  endRow: number
  startColumn: number
  endColumn: number
}

export interface GuardContext {
  keyKind: SheetKeyKind
  /** Rows in [first, last] whose identifier exists in the table. */
  syncedRows: (first: number, last: number) => Set<number>
  /** Number of rows and columns of the worksheet. */
  getBounds: () => { rows: number; cols: number }
}

function asRange(v: unknown): SheetRange | null {
  if (v && typeof v === 'object' && 'startRow' in v && 'startColumn' in v) {
    return v as SheetRange
  }
  return null
}

function rangesOf(params: unknown, selection: () => SheetRange[]): SheetRange[] {
  const p = (params ?? {}) as Record<string, unknown>
  const out: SheetRange[] = []
  const single = asRange(p.range)
  if (single) {
    out.push(single)
  }
  if (Array.isArray(p.ranges)) {
    for (const r of p.ranges) {
      const rr = asRange(r)
      if (rr) {
        out.push(rr)
      }
    }
  }
  return out.length > 0 ? out : selection()
}

const hitsRow0 = (r: SheetRange): boolean => r.startRow <= 0 && r.endRow >= 0
const hitsCol0 = (r: SheetRange): boolean => r.startColumn <= 0 && r.endColumn >= 0

// Univer's Direction enum: UP = 0, RIGHT = 1, DOWN = 2, LEFT = 3
const DIR_UP = 0
const DIR_RIGHT = 1
const DIR_DOWN = 2
const DIR_LEFT = 3

const VALUE_COMMANDS =
  /^sheet\.command\.(set-range-values|clear-selection-(content|all)|paste-|optional-paste|auto-fill|auto-clear-content|copy-down|copy-right|refill|text-to-number|split-text-to-columns|toggle-cell-checkbox)/

type CellMatrix = Record<string, Record<string, unknown>>

/** A Univer "object matrix": { row: { col: cellData } } with absolute indexes. */
function asMatrix(v: unknown): CellMatrix | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) {
    return null
  }
  const keys = Object.keys(v)
  if (keys.length === 0 || !keys.every((k) => /^\d+$/.test(k))) {
    return null
  }
  return v as CellMatrix
}

/** Rows (≥ 1) of the matrix that have a cell in column A. */
function idColumnRows(matrix: CellMatrix): number[] {
  return Object.keys(matrix)
    .filter((r) => Number(r) >= 1 && matrix[r] && Object.prototype.hasOwnProperty.call(matrix[r], '0'))
    .map(Number)
}

function protectedIdRows(rows: number[], ctx: GuardContext): number[] {
  if (rows.length === 0) {
    return []
  }
  if (ctx.keyKind === 'rowid') {
    return rows
  }
  let min = rows[0]
  let max = rows[0]
  for (const r of rows) {
    min = Math.min(min, r)
    max = Math.max(max, r)
  }
  const synced = ctx.syncedRows(min, max)
  return rows.filter((r) => synced.has(r))
}

/**
 * Find & replace: instead of cancelling the whole replacement, drop the cells
 * the application owns (A1 and identifiers of existing rows) from it, so the
 * rest of the cells are still replaced. Modifies `params` in place.
 */
function restrictReplacements(params: unknown, ctx: GuardContext): void {
  const replacements = (params as { replacements?: { value?: unknown }[] } | undefined)?.replacements
  if (!Array.isArray(replacements)) {
    return
  }
  for (const rep of replacements) {
    const matrix = asMatrix(rep.value)
    if (!matrix) {
      continue
    }
    if (matrix['0']) {
      delete matrix['0']['0']
    }
    for (const r of protectedIdRows(idColumnRows(matrix), ctx)) {
      delete matrix[String(r)]['0']
    }
  }
}

/**
 * Returns true when the command must be cancelled.
 * `ctx` lets us look at the existing identifiers before an edit happens.
 */
export function shouldCancelCommand(
  id: string,
  params: unknown,
  selection: () => SheetRange[],
  ctx: GuardContext
): boolean {
  if (!id.startsWith('sheet.command.')) {
    return false
  }

  // The first row and column stay frozen.
  if (/frozen/.test(id)) {
    return true
  }

  // Shifting cells would misalign data and identifiers.
  if (/^sheet\.command\.(delete-range-move|insert-range-move)/.test(id)) {
    return true
  }

  const p = (params ?? {}) as Record<string, unknown>

  // Univer wraps the cursor around to the opposite edge when an arrow key moves
  // past the last/first row or column and offers no setting to turn it off.
  // Cancel such moves so the cursor simply stops at the edge.
  if (id === 'sheet.command.move-selection') {
    const ranges = selection()
    if (ranges.length === 0) {
      return false
    }
    const { rows, cols } = ctx.getBounds()
    switch (p.direction) {
      case DIR_UP:
        return ranges.some((r) => r.startRow <= 0)
      case DIR_DOWN:
        return ranges.some((r) => r.endRow >= rows - 1)
      case DIR_LEFT:
        return ranges.some((r) => r.startColumn <= 0)
      case DIR_RIGHT:
        return ranges.some((r) => r.endColumn >= cols - 1)
      default:
        return false
    }
  }

  if (/^sheet\.command\.remove-row/.test(id)) {
    return rangesOf(params, selection).some(hitsRow0)
  }
  if (/^sheet\.command\.remove-col/.test(id)) {
    return rangesOf(params, selection).some(hitsCol0)
  }
  if (/^sheet\.command\.(insert-row-before|insert-multi-rows-above)/.test(id)) {
    return rangesOf(params, selection).some(hitsRow0)
  }
  if (/^sheet\.command\.insert-row(-by-range)?$/.test(id) && p.direction === DIR_UP) {
    return rangesOf(params, selection).some(hitsRow0)
  }
  if (/^sheet\.command\.(insert-col-before|insert-multi-cols-before)/.test(id)) {
    return rangesOf(params, selection).some(hitsCol0)
  }
  if (/^sheet\.command\.insert-col(-by-range)?$/.test(id) && p.direction === DIR_LEFT) {
    return rangesOf(params, selection).some(hitsCol0)
  }
  if (/^sheet\.command\.move-rows$/.test(id)) {
    const from = asRange(p.fromRange)
    const to = asRange(p.toRange)
    return (from !== null && hitsRow0(from)) || (to !== null && to.startRow <= 0)
  }
  if (/^sheet\.command\.move-cols$/.test(id)) {
    const from = asRange(p.fromRange)
    const to = asRange(p.toRange)
    return (from !== null && hitsCol0(from)) || (to !== null && to.startColumn <= 0)
  }
  if (/^sheet\.command\.move-range$/.test(id)) {
    return [p.fromRange, p.toRange].map(asRange).some((r) => r !== null && (hitsRow0(r) || hitsCol0(r)))
  }
  if (/^sheet\.command\.(add-worksheet-merge|remove-worksheet-merge)/.test(id)) {
    return rangesOf(params, selection).some((r) => hitsRow0(r) || hitsCol0(r))
  }

  if (id === 'sheet.command.replace') {
    restrictReplacements(params, ctx)
    return false
  }

  // Edits of values.
  if (VALUE_COMMANDS.test(id)) {
    // Matrix-valued edits (find & replace, paste) name their cells explicitly,
    // so judge those cells rather than the current selection.
    const matrix = id === 'sheet.command.set-range-values' ? asMatrix(p.value) : null
    if (matrix) {
      if (matrix['0']?.['0'] !== undefined) {
        return true
      }
      return protectedIdRows(idColumnRows(matrix), ctx).length > 0
    }
    const ranges = rangesOf(params, selection)
    // The corner cell (A1) is owned by the application.
    if (ranges.some((r) => hitsRow0(r) && hitsCol0(r))) {
      return true
    }
    // The identifier column: never editable for rowid, and never for rows that
    // already exist in the table (their identifier is what links them).
    for (const r of ranges) {
      if (!hitsCol0(r) || r.endRow < 1) {
        continue
      }
      if (ctx.keyKind === 'rowid') {
        return true
      }
      const first = Math.max(r.startRow, 1)
      const last = Math.min(r.endRow, first + 50000)
      if (ctx.syncedRows(first, last).size > 0) {
        return true
      }
    }
  }
  return false
}

// ── Mutation analysis (what did a change touch?) ──────────────────────────────

export interface MutationEffect {
  /** Cell values/formulas changed. */
  data: boolean
  /** Columns whose data changed, or null when it can't be told (structure changes). */
  dataCols: Set<number> | null
  /** Styles of row 1 / column A may have been altered, or the header text changed. */
  restyle: boolean
}

const STRUCTURE = /^sheet\.mutation\.(insert|remove|move)-(row|col|rows|cols|range)/

export function analyzeMutation(id: string, params: unknown): MutationEffect {
  const none: MutationEffect = { data: false, dataCols: new Set(), restyle: false }
  if (STRUCTURE.test(id)) {
    return { data: true, dataCols: null, restyle: true }
  }
  if (id !== 'sheet.mutation.set-range-values') {
    return none
  }
  const cellValue = (params as { cellValue?: Record<string, Record<string, Record<string, unknown>>> } | undefined)
    ?.cellValue
  if (!cellValue) {
    return none
  }
  const effect: MutationEffect = { data: false, dataCols: new Set(), restyle: false }
  for (const rKey of Object.keys(cellValue)) {
    const r = Number(rKey)
    const row = cellValue[rKey]
    for (const cKey of Object.keys(row)) {
      const c = Number(cKey)
      const cell = row[cKey]
      if (!cell) {
        continue
      }
      const hasData = 'v' in cell || 'f' in cell || 'p' in cell || 'si' in cell
      if (hasData) {
        effect.data = true
        effect.dataCols?.add(c)
        if (r === 0) {
          effect.restyle = true
        }
      }
      if ('s' in cell && (r === 0 || c === 0)) {
        effect.restyle = true
      }
    }
  }
  return effect
}
