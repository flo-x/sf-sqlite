<template>
  <div ref="rootEl" class="spreadsheets-view">
    <!-- Left: all spreadsheets -->
    <aside class="ss-list" :style="{ width: listWidth + 'px' }">
      <div class="ss-list-title">Spreadsheets</div>
      <div v-if="!sheets.length" class="ss-empty">
        No spreadsheets yet. Right-click a table in the Explorer or in a schema browser and choose
        "Open as Spreadsheet".
      </div>
      <div
        v-for="s in sheets"
        :key="s.id"
        class="ss-item"
        :class="{ active: current?.id === s.id }"
        @click="select(s.id)"
      >
        <div class="ss-item-main">
          <div class="ss-item-name">{{ s.name }}</div>
          <div class="ss-item-sub">{{ s.tableName }} · {{ s.updatedAt }}</div>
        </div>
        <button class="btn btn-ghost btn-sm" title="Delete spreadsheet" @click.stop="removeSheet(s)">✕</button>
      </div>
    </aside>

    <!-- Draggable divider -->
    <div class="split-divider" @mousedown.prevent="startDrag"></div>

    <!-- Right: editor -->
    <section class="ss-main">
      <div v-if="current" class="ss-toolbar">
        <input
          v-model="nameDraft"
          type="text"
          class="ss-name"
          title="Spreadsheet name"
          @keydown.enter.prevent="($event.target as HTMLInputElement).blur()"
          @blur="commitName"
        />
        <span class="badge badge-gray" :title="'Linked table'">{{ current.tableName }}</span>
        <span class="badge badge-gray" :title="'Row identifier'">id: {{ keyDescription }}</span>
        <div class="ss-toolbar-right">
          <button class="btn btn-secondary btn-sm" :disabled="busy || tableMissing" @click="refresh()">Refresh</button>
          <button class="btn btn-primary btn-sm" :disabled="busy || tableMissing" @click="startWriteback">Write back</button>
        </div>
      </div>
      <div class="ss-editor">
        <UniverSheet
          ref="sheetRef"
          :before-command="beforeCommand"
          @ready="onEngineReady"
          @mutation="onMutation"
        />
        <div v-if="!current" class="ss-placeholder">Select a spreadsheet, or open a table as a spreadsheet.</div>
        <div v-if="busy" class="ss-busy">{{ busyText }}</div>
        <div v-if="message" class="ss-message" :class="{ error: messageIsError }" role="status">
          <span class="ss-message-text">{{ message }}</span>
          <button class="btn btn-ghost btn-sm" @click="message = ''">✕</button>
        </div>
      </div>
    </section>

    <!-- Confirmation dialogs -->
    <div v-if="dialog" class="ss-overlay" @click.self="closeDialog(false)">
      <div class="ss-modal">
        <div class="ss-modal-title">{{ dialog.title }}</div>
        <div class="ss-modal-body">{{ dialog.body }}</div>
        <table v-if="dialog.counts" class="ss-counts">
          <tbody>
            <tr><td>Rows to create</td><td>{{ dialog.counts.created }}</td></tr>
            <tr><td>Rows to update</td><td>{{ dialog.counts.updated }}</td></tr>
            <tr><td>Rows not modified</td><td>{{ dialog.counts.unchanged }}</td></tr>
            <tr>
              <td>Rows to delete</td>
              <td>{{ dialog.checked ? dialog.counts.deleted : 0 }}</td>
            </tr>
            <tr v-if="dialog.counts.skipped"><td>Rows skipped (no valid identifier)</td><td>{{ dialog.counts.skipped }}</td></tr>
          </tbody>
        </table>
        <div v-if="dialog.note" class="ss-note">{{ dialog.note }}</div>
        <label v-if="dialog.checkLabel" class="ss-check">
          <input v-model="dialog.checked" type="checkbox" />
          {{ dialog.checkLabel }}
        </label>
        <div class="ss-modal-actions">
          <button class="btn btn-secondary" @click="closeDialog(false)">Cancel</button>
          <button class="btn btn-primary" @click="closeDialog(true)">{{ dialog.confirmLabel }}</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import UniverSheet from '../components/spreadsheet/UniverSheet.vue'
import type { SheetWritebackResult, Spreadsheet, SpreadsheetSummary } from '../../../shared/types'
import { useUiPrefs } from '../composables/useUiPrefs'
import {
  applyStyles,
  buildInitialSnapshot,
  buildPopulatedSnapshot,
  collectWriteback,
  computeLinkedColumns,
  extendFilterToLastRow,
  fillNewRowids,
  filteredOutRowCount,
  keyLabel,
  keyOf,
  readHeader,
  readTableKeys,
  refreshSheet,
  runWriteback,
  type LinkSpec,
  type SheetLike
} from '../utils/sheetLink'
import { analyzeMutation, shouldCancelCommand, type SheetRange } from '../utils/sheetGuard'

const route = useRoute()
const router = useRouter()
const prefs = useUiPrefs()

interface SheetHandle {
  load: (snapshot: unknown) => void
  unload: () => void
  save: () => unknown
  getSheet: () => SheetLike | null
  beginInternal: () => void
  endInternal: () => void
}
const sheetRef = ref<SheetHandle | null>(null)

const sheets = ref<SpreadsheetSummary[]>([])
const current = ref<Spreadsheet | null>(null)
const tableColumns = ref<string[]>([])
const tableMissing = ref(false)
const nameDraft = ref('')
const busy = ref(false)
const busyText = ref('')
const message = ref('')
const messageIsError = ref(false)

let syncedSet = new Set<string>()
let linkedCols = new Set<number>()

const keyDescription = computed(() => (current.value ? keyLabel(specOf(current.value)) : ''))

function specOf(s: Spreadsheet): LinkSpec {
  return { tableName: s.tableName, keyKind: s.keyKind, keyColumn: s.keyColumn }
}

const MESSAGE_SECONDS = 6
const ERROR_SECONDS = 15
let messageTimer: ReturnType<typeof setTimeout> | null = null

/** Shows a message that dismisses itself (errors stay a little longer). */
function notify(text: string, isError = false): void {
  message.value = text
  messageIsError.value = isError
  if (messageTimer) {
    clearTimeout(messageTimer)
  }
  messageTimer = setTimeout(() => {
    message.value = ''
    messageTimer = null
  }, (isError ? ERROR_SECONDS : MESSAGE_SECONDS) * 1000)
}

// ── Resizable list ────────────────────────────────────────────────────────────

const LIST_WIDTH_KEY = 'spreadsheets-list-width'
const rootEl = ref<HTMLElement | null>(null)
const listWidth = ref<number>(Number(localStorage.getItem(LIST_WIDTH_KEY)) || 240)

function startDrag(): void {
  const root = rootEl.value
  if (!root) {
    return
  }
  const onMove = (ev: MouseEvent): void => {
    const rect = root.getBoundingClientRect()
    listWidth.value = Math.min(Math.max(160, ev.clientX - rect.left), Math.max(160, rect.width * 0.6))
  }
  const onUp = (): void => {
    document.removeEventListener('mousemove', onMove)
    document.removeEventListener('mouseup', onUp)
    localStorage.setItem(LIST_WIDTH_KEY, String(Math.round(listWidth.value)))
  }
  document.addEventListener('mousemove', onMove)
  document.addEventListener('mouseup', onUp)
}

// ── Engine readiness ──────────────────────────────────────────────────────────

let resolveReady: (() => void) | null = null
const readyPromise = new Promise<void>((resolve) => {
  resolveReady = resolve
})
function onEngineReady(): void {
  resolveReady?.()
}

// ── Generic confirmation dialog ───────────────────────────────────────────────

interface DialogState {
  title: string
  body: string
  confirmLabel: string
  counts?: SheetWritebackResult
  checkLabel?: string
  /** Extra paragraph shown below the counts. */
  note?: string
  checked: boolean
}
const dialog = ref<DialogState | null>(null)
let dialogResolve: ((v: { ok: boolean; checked: boolean }) => void) | null = null

function askDialog(d: Omit<DialogState, 'checked'> & { checked?: boolean }): Promise<{ ok: boolean; checked: boolean }> {
  dialog.value = { ...d, checked: d.checked ?? false }
  return new Promise((resolve) => {
    dialogResolve = resolve
  })
}
function closeDialog(ok: boolean): void {
  const checked = dialog.value?.checked ?? false
  dialog.value = null
  dialogResolve?.({ ok, checked })
  dialogResolve = null
}

// ── Spreadsheet list ──────────────────────────────────────────────────────────

async function loadList(): Promise<void> {
  try {
    sheets.value = await window.api.sheetList()
  } catch {
    sheets.value = []
  }
}

function select(id: number): void {
  void router.push(`/spreadsheets/${id}`)
}

async function removeSheet(s: SpreadsheetSummary): Promise<void> {
  const { ok } = await askDialog({
    title: 'Delete spreadsheet',
    body: `Delete "${s.name}"? The table "${s.tableName}" is not affected.`,
    confirmLabel: 'Delete'
  })
  if (!ok) {
    return
  }
  await window.api.sheetDelete(s.id)
  if (current.value?.id === s.id) {
    cancelSave()
    sheetRef.value?.unload()
    current.value = null
    void router.push('/spreadsheets')
  }
  await loadList()
}

async function commitName(): Promise<void> {
  const s = current.value
  const name = nameDraft.value.trim()
  if (!s) {
    return
  }
  if (!name) {
    nameDraft.value = s.name
    return
  }
  if (name !== s.name) {
    s.name = name
    await window.api.sheetUpdate(s.id, { name })
    await loadList()
  }
}

// ── Opening a spreadsheet ─────────────────────────────────────────────────────

let openToken = 0

async function openSheet(id: number): Promise<void> {
  if (current.value?.id === id) {
    return
  }
  const token = ++openToken
  await flushSave()
  const sp = await window.api.sheetGet(id)
  if (!sp) {
    notify('This spreadsheet no longer exists.', true)
    await loadList()
    return
  }
  await readyPromise
  if (token !== openToken) {
    return
  }

  tableMissing.value = false
  try {
    const info = await window.api.sheetTableInfo(sp.tableName)
    if (!info.columns.length) {
      throw new Error('missing')
    }
    tableColumns.value = info.columns.map((c) => c.name)
  } catch {
    tableColumns.value = []
    tableMissing.value = true
  }

  const spec = specOf(sp)
  const unitId = `sheet-${sp.id}-${Date.now()}`
  let snapshot: Record<string, unknown>
  let populated = false
  if (sp.workbookJson) {
    snapshot = JSON.parse(sp.workbookJson) as Record<string, unknown>
    snapshot.id = unitId
  } else if (!tableMissing.value) {
    // New spreadsheet: put the table data straight into the workbook.
    busy.value = true
    busyText.value = 'Loading table…'
    try {
      const built = await buildPopulatedSnapshot(spec, tableColumns.value, prefs.spreadsheetRowLimit, unitId)
      snapshot = built.snapshot
      sp.syncedKeys = built.syncedKeys
      populated = true
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), true)
      snapshot = buildInitialSnapshot(spec, tableColumns.value, unitId)
    } finally {
      busy.value = false
    }
    if (token !== openToken) {
      return
    }
  } else {
    snapshot = buildInitialSnapshot(spec, tableColumns.value, unitId)
  }

  message.value = ''
  current.value = sp
  nameDraft.value = sp.name
  syncedSet = new Set(sp.syncedKeys)
  linkedCols = new Set()
  sheetRef.value?.load(snapshot)

  if (tableMissing.value) {
    notify(`The table "${sp.tableName}" no longer exists. The spreadsheet is kept but cannot be refreshed.`, true)
    return
  }
  if (populated) {
    // Data is already in the workbook: just record the sync state and style it.
    syncedSet = new Set(sp.syncedKeys)
    sp.dirty = false
    await window.api.sheetUpdate(sp.id, { syncedKeys: sp.syncedKeys, dirty: false })
    applyOwnStyles()
    scheduleSave()
    notify(`Loaded ${sp.syncedKeys.length.toLocaleString()} row(s) from the table.`)
    return
  }
  await refresh(true)
}

watch(
  () => [route.path, route.params.id] as const,
  ([path, id]) => {
    if (!path.startsWith('/spreadsheets')) {
      return
    }
    const n = Number(id)
    if (id && Number.isFinite(n)) {
      void openSheet(n)
    }
  },
  { immediate: true }
)

onMounted(() => void loadList())
onActivated(() => void loadList())
onDeactivated(() => void flushSave())
onBeforeUnmount(() => void flushSave())

// ── Styles ────────────────────────────────────────────────────────────────────

function applyOwnStyles(): void {
  const sheet = sheetRef.value?.getSheet()
  const sp = current.value
  if (!sheet || !sp) {
    return
  }
  sheetRef.value?.beginInternal()
  try {
    const { header, lastRow, lastCol } = readHeader(sheet)
    const linked = computeLinkedColumns(header, tableColumns.value, specOf(sp))
    linkedCols = new Set(linked.map((l) => l.col))
    applyStyles(sheet, linked, lastRow, lastCol)
  } finally {
    sheetRef.value?.endInternal()
  }
}

let restyleTimer: ReturnType<typeof setTimeout> | null = null
function scheduleRestyle(): void {
  if (restyleTimer) {
    clearTimeout(restyleTimer)
  }
  restyleTimer = setTimeout(() => {
    restyleTimer = null
    applyOwnStyles()
  }, 150)
}

// ── Guarding user edits ───────────────────────────────────────────────────────

function beforeCommand(id: string, params: unknown, selection: () => SheetRange[]): boolean {
  const sp = current.value
  if (!sp) {
    return false
  }
  const cancel = shouldCancelCommand(id, params, selection, {
    keyKind: sp.keyKind,
    getBounds: () => {
      const sheet = sheetRef.value?.getSheet()
      return { rows: sheet?.getMaxRows() ?? 0, cols: sheet?.getMaxColumns() ?? 0 }
    },
    syncedRows: (first, last) => {
      const rows = new Set<number>()
      const sheet = sheetRef.value?.getSheet()
      if (!sheet) {
        return rows
      }
      const end = Math.min(last, sheet.getLastRow())
      if (end < first) {
        return rows
      }
      const vals = sheet.getRange(first, 0, end - first + 1, 1).getValues()
      vals.forEach((r, i) => {
        const k = keyOf(r[0])
        if (k !== null && syncedSet.has(k)) {
          rows.add(first + i)
        }
      })
      return rows
    }
  })
  if (cancel && id !== 'sheet.command.move-selection') {
    notify('The header row, the identifier column and the frozen panes are managed by the application.', false)
  }
  return cancel
}

function onMutation(e: { id: string; params: unknown; internal: boolean }): void {
  scheduleSave()
  if (e.internal || !current.value) {
    return
  }
  const effect = analyzeMutation(e.id, e.params)
  if (effect.data) {
    const touchesLinked =
      effect.dataCols === null || [...effect.dataCols].some((c) => c === 0 || linkedCols.has(c))
    if (touchesLinked) {
      void markDirty()
    }
  }
  if (effect.restyle) {
    scheduleRestyle()
  }
}

async function markDirty(): Promise<void> {
  const sp = current.value
  if (sp && !sp.dirty) {
    sp.dirty = true
    await window.api.sheetUpdate(sp.id, { dirty: true })
  }
}

// ── Autosave ──────────────────────────────────────────────────────────────────

let saveTimer: ReturnType<typeof setTimeout> | null = null

function scheduleSave(): void {
  if (!current.value) {
    return
  }
  if (saveTimer) {
    clearTimeout(saveTimer)
  }
  saveTimer = setTimeout(() => void saveNow(), 800)
}

function cancelSave(): void {
  if (saveTimer) {
    clearTimeout(saveTimer)
    saveTimer = null
  }
}

async function saveNow(): Promise<void> {
  cancelSave()
  const sp = current.value
  if (!sp || !sheetRef.value) {
    return
  }
  const snap = sheetRef.value.save()
  if (snap) {
    await window.api.sheetUpdate(sp.id, { workbookJson: JSON.stringify(snap) })
  }
}

async function flushSave(): Promise<void> {
  if (saveTimer) {
    await saveNow()
  }
}

// ── Refresh ───────────────────────────────────────────────────────────────────

async function refresh(initial = false): Promise<void> {
  const sp = current.value
  const handle = sheetRef.value
  const sheet = handle?.getSheet()
  if (!sp || !handle || !sheet || busy.value) {
    return
  }
  if (sp.dirty && !initial) {
    const { ok } = await askDialog({
      title: 'Refresh from table',
      body: 'Cells of linked columns have been edited since the last synchronisation. Refreshing replaces them with the table data (cells containing formulas are kept). Continue?',
      confirmLabel: 'Refresh'
    })
    if (!ok) {
      return
    }
  } else if (sp.dirty && initial) {
    const { ok } = await askDialog({
      title: 'Unsaved changes in linked columns',
      body: 'This spreadsheet has edits in linked columns that were not written back. Opening it refreshes them from the table (cells containing formulas are kept). Continue refreshing?',
      confirmLabel: 'Refresh'
    })
    if (!ok) {
      applyOwnStyles()
      return
    }
  }

  busy.value = true
  busyText.value = 'Refreshing from table…'
  handle.beginInternal()
  try {
    const info = await window.api.sheetTableInfo(sp.tableName)
    tableColumns.value = info.columns.map((c) => c.name)
    const res = await refreshSheet(sheet, specOf(sp), tableColumns.value, sp.syncedKeys, prefs.spreadsheetRowLimit)
    sp.syncedKeys = res.syncedKeys
    sp.dirty = false
    syncedSet = new Set(res.syncedKeys)
    await window.api.sheetUpdate(sp.id, { syncedKeys: res.syncedKeys, dirty: false })
    if (res.rowsAdded > 0) {
      extendFilterToLastRow(sheet)
    }
    applyOwnStyles()
    notify(
      `Refreshed: ${res.rowsAdded} row(s) added, ${res.rowsRemoved} row(s) removed, ` +
        `${res.linked.length} linked column(s).`
    )
    scheduleSave()
  } catch (err) {
    notify(err instanceof Error ? err.message : String(err), true)
  } finally {
    handle.endInternal()
    busy.value = false
  }
}

function hiddenNote(sheet: SheetLike): string | undefined {
  const hidden = filteredOutRowCount(sheet)
  return hidden > 0
    ? `${hidden.toLocaleString()} row(s) are currently hidden by a filter. They are still included in the write back, ` +
        'with the counts above. Clear the filter to see them.'
    : undefined
}

// ── Write back ────────────────────────────────────────────────────────────────

async function startWriteback(): Promise<void> {
  const sp = current.value
  const handle = sheetRef.value
  const sheet = handle?.getSheet()
  if (!sp || !handle || !sheet || busy.value) {
    return
  }
  busy.value = true
  busyText.value = 'Preparing write back…'
  try {
    const spec = specOf(sp)
    const plan = collectWriteback(sheet, spec, tableColumns.value)
    if (!plan.linked.length) {
      notify('No column header matches a table column, so there is nothing to write back.', true)
      return
    }
    const dry = await runWriteback(spec, plan, sp.syncedKeys, true, true)
    busy.value = false
    const { ok, checked } = await askDialog({
      title: `Write back to "${sp.tableName}"`,
      body: `${plan.linked.length} linked column(s): ${plan.linked.map((l) => l.name).join(', ')}.`,
      confirmLabel: 'Write back',
      counts: dry,
      note: hiddenNote(sheet),
      checkLabel: 'Delete table rows that were removed from the spreadsheet'
    })
    if (!ok) {
      return
    }
    busy.value = true
    busyText.value = 'Writing to table…'
    const result = await runWriteback(spec, plan, sp.syncedKeys, checked, false)
    handle.beginInternal()
    try {
      fillNewRowids(sheet, plan, result)
    } finally {
      handle.endInternal()
    }
    const keys = await readTableKeys(spec)
    sp.syncedKeys = keys
    syncedSet = new Set(keys)
    sp.dirty = false
    await window.api.sheetUpdate(sp.id, { syncedKeys: keys, dirty: false })
    applyOwnStyles()
    scheduleSave()
    notify(
      `Written back: ${result.created} created, ${result.updated} updated, ` +
        `${result.unchanged} not modified, ${result.deleted} deleted.`
    )
  } catch (err) {
    notify(err instanceof Error ? err.message : String(err), true)
  } finally {
    busy.value = false
  }
}
</script>

<style scoped>
.spreadsheets-view {
  height: 100%;
  display: flex;
  position: relative;
  min-width: 0;
}

.ss-list {
  flex-shrink: 0;
  background: var(--surface);
  overflow-y: auto;
}
.split-divider { width: 5px; flex-shrink: 0; cursor: col-resize; position: relative; z-index: 1; background: transparent; }
.split-divider::after { content: ''; position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); width: 3px; height: 48px; border-radius: 99px; background: var(--border); transition: background 0.15s, height 0.15s; }
.split-divider:hover::after, .split-divider:active::after { background: var(--primary); height: 64px; }
.ss-list-title { padding: 12px 14px; font-weight: 600; font-size: 13px; border-bottom: 1px solid var(--border); }
.ss-empty { padding: 14px; font-size: 12px; color: var(--text-muted); line-height: 1.5; }
.ss-item {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 8px 10px 8px 14px;
  cursor: pointer;
  border-left: 3px solid transparent;
}
.ss-item:hover { background: var(--surface2); }
.ss-item.active { background: #eff6ff; border-left-color: var(--primary); }
.ss-item-main { flex: 1; min-width: 0; }
.ss-item-name { font-size: 13px; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ss-item-sub { font-size: 11px; color: var(--text-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.ss-main { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.ss-toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--border);
  background: var(--surface);
}
.ss-name { width: 260px; font-weight: 600; }
.ss-toolbar-right { margin-left: auto; display: flex; gap: 8px; }
/* Floats over the sheet so showing/hiding it never shifts the layout. */
.ss-message {
  position: absolute;
  top: 12px;
  right: 24px;
  max-width: min(520px, calc(100% - 48px));
  z-index: 40;
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 8px 8px 8px 14px;
  font-size: 12px;
  line-height: 1.45;
  background: #ecfdf5;
  color: #065f46;
  border: 1px solid #a7f3d0;
  border-radius: var(--radius);
  box-shadow: var(--shadow-md);
}
.ss-message-text { flex: 1; min-width: 0; overflow-wrap: anywhere; padding-top: 3px; }
.ss-message.error { background: #fee2e2; color: #991b1b; border-color: #fca5a5; }

.ss-editor { flex: 1; min-height: 0; position: relative; }
.ss-placeholder {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--bg);
  color: var(--text-muted);
  font-size: 13px;
  z-index: 20;
}
.ss-busy {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(255, 255, 255, 0.6);
  font-size: 13px;
  z-index: 30;
}

.ss-overlay {
  position: absolute;
  inset: 0;
  background: rgba(0, 0, 0, 0.45);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 200;
}
.ss-modal {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 22px 24px;
  max-width: 460px;
  width: calc(100% - 48px);
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.25);
  max-height: calc(100% - 48px);
  display: flex;
  flex-direction: column;
}
.ss-modal-title { font-weight: 600; font-size: 14px; margin-bottom: 10px; flex-shrink: 0; }
.ss-modal-body {
  font-size: 13px;
  line-height: 1.55;
  overflow-y: auto;
  min-height: 0;
  overflow-wrap: anywhere;
}
.ss-counts { flex-shrink: 0; margin: 12px 0; font-size: 13px; border-collapse: collapse; width: 100%; }
.ss-counts td { padding: 3px 0; }
.ss-counts td:last-child { text-align: right; font-variant-numeric: tabular-nums; font-weight: 600; }
.ss-note {
  flex-shrink: 0;
  margin: 4px 0 8px;
  padding: 8px 10px;
  font-size: 12px;
  line-height: 1.45;
  border-radius: var(--radius-sm);
  background: #fef3c7;
  color: #92400e;
  border: 1px solid #fcd34d;
}
.ss-check { display: flex; align-items: center; gap: 8px; font-size: 13px; margin-top: 6px; }
.ss-modal-actions { flex-shrink: 0; margin-top: 18px; display: flex; justify-content: flex-end; gap: 8px; }
</style>
