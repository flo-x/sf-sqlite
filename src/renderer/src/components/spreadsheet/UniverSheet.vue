<template>
  <div class="univer-sheet">
    <div v-if="loading" class="univer-loading">Loading spreadsheet…</div>
    <div v-if="loadError" class="alert alert-error" style="margin: 12px;">{{ loadError }}</div>
    <div ref="containerEl" class="univer-container"></div>
  </div>
</template>

<script setup lang="ts">
/**
 * Univer Sheets (https://univer.ai), Apache-2.0 licensed.
 * Loaded lazily via dynamic import so its bundle is only fetched when this
 * view is actually opened, not on every app startup.
 *
 * Uses the "preset" API (createUniver), which is framework-agnostic — Univer
 * mounts itself into a plain container element. Note that Univer's own UI
 * (toolbar, menus, dialogs) is internally built with React; react/react-dom
 * are required peer dependencies of @univerjs/preset-sheets-core, not
 * something this app's own Vue code depends on directly.
 *
 * This component is a thin wrapper: it owns the Univer instance, loads/saves
 * workbook snapshots, forwards mutation events and lets the parent veto
 * commands. All table-linking logic lives in utils/sheetLink.ts.
 */
import { onMounted, onUnmounted, ref } from 'vue'
import type { SheetLike } from '../../utils/sheetLink'
import type { SheetRange } from '../../utils/sheetGuard'

const props = defineProps<{
  /** Return true to cancel the command. Not called while an internal change is running. */
  beforeCommand?: (id: string, params: unknown, selection: () => SheetRange[]) => boolean
}>()

const emit = defineEmits<{
  ready: []
  mutation: [e: { id: string; params: unknown; internal: boolean }]
}>()

const containerEl = ref<HTMLElement | null>(null)
const loading = ref(true)
const loadError = ref('')

// Kept outside refs — these are non-reactive third-party instances, not Vue state.
interface UniverApiLike {
  createWorkbook: (data: unknown) => WorkbookLike
  disposeUnit: (id: string) => boolean
  addEvent: (name: string, cb: (e: any) => void) => { dispose: () => void }
  Event: { BeforeCommandExecute: string; CommandExecuted: string }
}
interface WorkbookLike {
  getId: () => string
  getActiveSheet: () => any
  save: () => unknown
}
let univerInstance: { dispose: () => void } | null = null
let api: UniverApiLike | null = null
let workbook: WorkbookLike | null = null
let internalDepth = 0
const disposables: { dispose: () => void }[] = []

function selectionRanges(): SheetRange[] {
  try {
    const list = workbook?.getActiveSheet()?.getSelection()?.getActiveRangeList() ?? []
    return list.map((r: { getRange: () => SheetRange }) => r.getRange())
  } catch {
    return []
  }
}

onMounted(async () => {
  try {
    const [{ createUniver, LocaleType, mergeLocales }, sheetsCore, sheetsCoreEnUS, findReplace, findReplaceEnUS, filter, filterEnUS] =
      await Promise.all([
        import('@univerjs/presets'),
        import('@univerjs/preset-sheets-core'),
        import('@univerjs/preset-sheets-core/locales/en-US'),
        import('@univerjs/preset-sheets-find-replace'),
        import('@univerjs/preset-sheets-find-replace/locales/en-US'),
        import('@univerjs/preset-sheets-filter'),
        import('@univerjs/preset-sheets-filter/locales/en-US'),
        import('@univerjs/preset-sheets-core/lib/index.css'),
        import('@univerjs/preset-sheets-find-replace/lib/index.css'),
        import('@univerjs/preset-sheets-filter/lib/index.css')
      ])

    if (!containerEl.value) return

    const { univer, univerAPI } = createUniver({
      locale: LocaleType.EN_US,
      locales: {
        [LocaleType.EN_US]: mergeLocales(sheetsCoreEnUS.default, findReplaceEnUS.default, filterEnUS.default)
      },
      presets: [
        sheetsCore.UniverSheetsCorePreset({
          container: containerEl.value,
          sheets: {
            // Numbers stored as text are intentional here (table values keep
            // their text type): hide the green corner mark and its tooltip.
            disableForceStringMark: true,
            disableForceStringAlert: true
          }
        }),
        findReplace.UniverSheetsFindReplacePreset(),
        filter.UniverSheetsFilterPreset()
      ]
    })
    univerInstance = univer
    api = univerAPI as unknown as UniverApiLike

    disposables.push(
      api.addEvent(api.Event.BeforeCommandExecute, (e) => {
        if (internalDepth > 0 || !props.beforeCommand) {
          return
        }
        if (props.beforeCommand(e.id, e.params, selectionRanges)) {
          e.cancel = true
        }
      }),
      api.addEvent(api.Event.CommandExecuted, (e) => {
        // CommandType.MUTATION === 2
        if (e.type !== 2) {
          return
        }
        emit('mutation', { id: e.id, params: e.params, internal: internalDepth > 0 })
      })
    )
    emit('ready')
  } catch (err) {
    loadError.value = err instanceof Error ? err.message : String(err)
  } finally {
    loading.value = false
  }
})

onUnmounted(() => {
  for (const d of disposables) {
    d.dispose()
  }
  disposables.length = 0
  univerInstance?.dispose()
  univerInstance = null
  api = null
  workbook = null
})

/** Replaces the current workbook with the given snapshot. */
function load(snapshot: unknown): void {
  if (!api) {
    throw new Error('Spreadsheet engine is not ready')
  }
  internalDepth++
  try {
    if (workbook) {
      api.disposeUnit(workbook.getId())
      workbook = null
    }
    workbook = api.createWorkbook(snapshot)
  } finally {
    internalDepth--
  }
}

function unload(): void {
  if (api && workbook) {
    api.disposeUnit(workbook.getId())
    workbook = null
  }
}

function save(): unknown {
  return workbook ? workbook.save() : null
}

function getSheet(): SheetLike | null {
  return (workbook?.getActiveSheet() as SheetLike | undefined) ?? null
}

/** While > 0, changes are treated as application-made (not vetoed, not user edits). */
function beginInternal(): void {
  internalDepth++
}
function endInternal(): void {
  internalDepth = Math.max(0, internalDepth - 1)
}

defineExpose({ load, unload, save, getSheet, beginInternal, endInternal })
</script>

<style scoped>
.univer-sheet {
  height: 100%;
  display: flex;
  flex-direction: column;
  position: relative;
}

.univer-container {
  flex: 1;
  min-height: 0;
}

.univer-loading {
  position: absolute;
  top: 12px;
  left: 12px;
  font-size: 13px;
  color: var(--text-muted);
  z-index: 10;
}
</style>
