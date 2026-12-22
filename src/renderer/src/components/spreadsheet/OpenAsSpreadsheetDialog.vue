<template>
  <div class="oas-overlay" @click.self="emit('close')">
    <div class="oas-modal">
      <div class="oas-title">Open "{{ tableName }}" as spreadsheet</div>

      <div v-if="loading" class="oas-body">Checking table…</div>

      <template v-else-if="fatalError">
        <div class="alert alert-error">{{ fatalError }}</div>
        <div class="oas-actions">
          <button class="btn btn-secondary" @click="emit('close')">Close</button>
        </div>
      </template>

      <!-- Pick an existing spreadsheet or create a new one -->
      <template v-else-if="mode === 'pick'">
        <div class="oas-body">
          This table already has {{ existing.length === 1 ? 'a spreadsheet' : 'spreadsheets' }}. Select one to open, or create a new one.
        </div>
        <div class="oas-list">
          <label v-for="s in existing" :key="s.id" class="oas-list-item">
            <input v-model="pickedId" type="radio" :value="s.id" />
            <span class="oas-list-name">{{ s.name }}</span>
            <span class="oas-muted">updated {{ s.updatedAt }}</span>
          </label>
        </div>
        <div class="oas-actions">
          <button class="btn btn-secondary" @click="emit('close')">Cancel</button>
          <button class="btn btn-secondary" @click="mode = 'create'">Create new…</button>
          <button class="btn btn-primary" :disabled="pickedId === null" @click="openExisting">Open</button>
        </div>
      </template>

      <!-- Create a new spreadsheet -->
      <template v-else>
        <div class="form-group">
          <label>Spreadsheet name</label>
          <input v-model="name" type="text" style="width: 100%;" />
        </div>

        <div class="form-group">
          <label>Row identifier</label>
          <div v-if="info?.pkColumn" class="oas-body">
            Primary key <strong>{{ info.pkColumn }}</strong> (selected automatically).
          </div>
          <template v-else>
            <label class="oas-radio">
              <input v-model="keyChoice" type="radio" value="column" :disabled="!info?.columns.length" />
              Column
              <select v-model="keyColumn" :disabled="keyChoice !== 'column'">
                <option v-for="c in info?.columns ?? []" :key="c.name" :value="c.name">{{ c.name }}</option>
              </select>
            </label>
            <label class="oas-radio">
              <input v-model="keyChoice" type="radio" value="rowid" />
              rowid
            </label>
            <div v-if="keyChoice === 'rowid'" class="oas-warning">
              Warning: the rowid of a row changes when the table is reloaded (for example by an extract job that
              replaces it) or when the database is vacuumed. The spreadsheet could then be linked to the wrong rows.
            </div>
          </template>
        </div>

        <div v-if="error" class="alert alert-error" style="margin-bottom: 10px;">{{ error }}</div>

        <div class="oas-actions">
          <button class="btn btn-secondary" @click="existing.length ? (mode = 'pick') : emit('close')">
            {{ existing.length ? 'Back' : 'Cancel' }}
          </button>
          <button class="btn btn-primary" :disabled="creating || !name.trim()" @click="create">Create</button>
        </div>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import type { SheetTableInfo, SpreadsheetSummary } from '../../../../shared/types'
import { useUiPrefs } from '../../composables/useUiPrefs'

const props = defineProps<{ tableName: string }>()
const emit = defineEmits<{ close: [] }>()

const router = useRouter()
const prefs = useUiPrefs()

const loading = ref(true)
const fatalError = ref('')
const error = ref('')
const creating = ref(false)
const info = ref<SheetTableInfo | null>(null)
const existing = ref<SpreadsheetSummary[]>([])
const mode = ref<'pick' | 'create'>('create')
const pickedId = ref<number | null>(null)

const name = ref(`${props.tableName} Spreadsheet`)
const keyChoice = ref<'column' | 'rowid'>('column')
const keyColumn = ref('')

onMounted(async () => {
  try {
    const i = await window.api.sheetTableInfo(props.tableName)
    if (i.rowCount > prefs.spreadsheetRowLimit) {
      fatalError.value =
        `This table has ${i.rowCount.toLocaleString()} rows, which is over the limit of ` +
        `${prefs.spreadsheetRowLimit.toLocaleString()} rows. The limit can be changed in Settings.`
      return
    }
    info.value = i
    keyColumn.value = i.columns[0]?.name ?? ''
    if (!i.columns.length) {
      keyChoice.value = 'rowid'
    }
    existing.value = await window.api.sheetList(props.tableName)
    if (existing.value.length) {
      mode.value = 'pick'
      pickedId.value = existing.value[0].id
    }
  } catch (err) {
    fatalError.value = err instanceof Error ? err.message : String(err)
  } finally {
    loading.value = false
  }
})

function openExisting(): void {
  if (pickedId.value === null) {
    return
  }
  void router.push(`/spreadsheets/${pickedId.value}`)
  emit('close')
}

async function create(): Promise<void> {
  if (!info.value) {
    return
  }
  error.value = ''
  creating.value = true
  try {
    let keyKind: 'pk' | 'column' | 'rowid'
    let column: string | null
    if (info.value.pkColumn) {
      keyKind = 'pk'
      column = info.value.pkColumn
    } else if (keyChoice.value === 'rowid') {
      keyKind = 'rowid'
      column = null
    } else {
      keyKind = 'column'
      column = keyColumn.value
      if (!(await window.api.sheetColumnUnique(props.tableName, column))) {
        error.value = `Column "${column}" contains empty or duplicate values and cannot identify rows.`
        return
      }
    }
    const id = await window.api.sheetCreate({
      name: name.value.trim(),
      tableName: props.tableName,
      keyKind,
      keyColumn: column
    })
    void router.push(`/spreadsheets/${id}`)
    emit('close')
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  } finally {
    creating.value = false
  }
}
</script>

<style scoped>
.oas-overlay {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.45);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 300;
}
.oas-modal {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 22px 24px;
  max-width: 460px;
  width: calc(100% - 48px);
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.25);
}
.oas-title { font-weight: 600; font-size: 14px; margin-bottom: 14px; }
.oas-body { font-size: 13px; line-height: 1.55; }
.oas-muted { color: var(--text-muted); font-size: 12px; }
.oas-actions { margin-top: 18px; display: flex; justify-content: flex-end; gap: 8px; }
.oas-list { margin-top: 10px; display: flex; flex-direction: column; gap: 6px; max-height: 220px; overflow: auto; }
.oas-list-item { display: flex; align-items: center; gap: 8px; font-size: 13px; cursor: pointer; }
.oas-list-name { font-weight: 500; }
.oas-radio { display: flex; align-items: center; gap: 8px; font-size: 13px; margin: 4px 0; }
.oas-warning {
  margin-top: 6px;
  padding: 8px 10px;
  font-size: 12px;
  border-radius: var(--radius-sm);
  background: #fef3c7;
  color: #92400e;
  border: 1px solid #fcd34d;
}
</style>
