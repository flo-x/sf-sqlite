import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { SavedQuery, PagedQueryResult, SortCriterion } from '../../../shared/types'

export interface QueryTab {
  key: string
  savedId: number | null
  name: string
  sqlText: string
  result: PagedQueryResult | null
  executing: boolean
  viewState: string | null
  sortCriteria: SortCriterion[]
}

export const useQueryStore = defineStore('query', () => {
  const tabs = ref<QueryTab[]>([])
  const activeTabKey = ref<string | null>(null)
  const expandedTables = ref<Set<string>>(new Set())
  const initialized = ref(false)
  // Names of every stored query (open or closed); used to pick unique default names.
  const storedNames = ref<string[]>([])

  /** Smallest "Untitled Query N" not used by an open tab or any stored query. */
  function nextUntitledName(): string {
    const used = new Set<string>([...storedNames.value, ...tabs.value.map((t) => t.name)])
    let n = 1
    while (used.has(`Untitled Query ${n}`)) {
      n++
    }
    return `Untitled Query ${n}`
  }

  function setStoredNames(names: string[]): void {
    storedNames.value = names
  }

  function newTab(name?: string, sql?: string): QueryTab {
    const key = `tab-${Date.now()}-${Math.random()}`
    const tab: QueryTab = {
      key,
      savedId: null,
      name: name ?? nextUntitledName(),
      sqlText: sql ?? '',
      result: null,
      executing: false,
      viewState: null,
      sortCriteria: []
    }
    tabs.value.push(tab)
    activeTabKey.value = key
    return tab
  }

  /**
   * Restore tabs on startup (or when a database is opened). Only queries that
   * were open as tabs are restored; closed queries stay available in the
   * "Saved Queries" list.
   */
  function loadQueries(queries: SavedQuery[]): void {
    storedNames.value = queries.map((q) => q.name)
    const openTabs = queries
      .filter((q) => q.isOpen)
      .sort((a, b) => a.tabOrder - b.tabOrder || a.id - b.id)
      .map((q) => ({
        key: `saved-${q.id}`,
        savedId: q.id,
        name: q.name,
        sqlText: q.sqlText,
        result: null,
        executing: false,
        viewState: q.viewState,
        sortCriteria: [] as SortCriterion[]
      }))
    // Preserve any tabs that were added before initialization
    // (e.g. from "Open in Query Editor" in DB Explorer before visiting this view).
    const pendingTabs = tabs.value.filter((t) => t.savedId === null)
    tabs.value = [...openTabs, ...pendingTabs]
    if (tabs.value.length === 0) {
      newTab()
    } else if (!activeTabKey.value || !tabs.value.some((t) => t.key === activeTabKey.value)) {
      activeTabKey.value = tabs.value[0]?.key ?? null
    }
    initialized.value = true
  }

  function getActiveTab(): QueryTab | undefined {
    return tabs.value.find((t) => t.key === activeTabKey.value)
  }

  function setActiveTab(key: string): void {
    activeTabKey.value = key
  }

  function updateSql(key: string, sql: string): void {
    const tab = tabs.value.find((t) => t.key === key)
    if (tab) tab.sqlText = sql
  }

  function setSavedId(key: string, savedId: number): void {
    const tab = tabs.value.find((t) => t.key === key)
    if (tab) {
      tab.savedId = savedId
    }
  }

  function setResult(key: string, result: PagedQueryResult): void {
    const tab = tabs.value.find((t) => t.key === key)
    if (tab) {
      tab.result = result
    }
  }

  function updateResultPage(key: string, rows: unknown[][], offset: number, truncatedByBytes?: boolean): void {
    const tab = tabs.value.find((t) => t.key === key)
    if (tab?.result) {
      tab.result = { ...tab.result, rows, offset, truncatedByBytes }
    }
  }

  function updateSortCriteria(key: string, criteria: SortCriterion[]): void {
    const tab = tabs.value.find((t) => t.key === key)
    if (tab) {
      tab.sortCriteria = criteria
    }
  }

  function setExecuting(key: string, val: boolean): void {
    const tab = tabs.value.find((t) => t.key === key)
    if (tab) tab.executing = val
  }

  function closeTab(key: string): void {
    const idx = tabs.value.findIndex((t) => t.key === key)
    if (idx < 0) return
    tabs.value.splice(idx, 1)
    if (activeTabKey.value === key) {
      activeTabKey.value = tabs.value[Math.max(0, idx - 1)]?.key ?? null
      if (!activeTabKey.value && tabs.value.length === 0) newTab()
    }
  }

  function toggleTableExpanded(name: string): void {
    if (expandedTables.value.has(name)) expandedTables.value.delete(name)
    else expandedTables.value.add(name)
  }

  return {
    tabs,
    activeTabKey,
    expandedTables,
    initialized,
    setStoredNames,
    newTab,
    loadQueries,
    getActiveTab,
    setActiveTab,
    updateSql,
    setSavedId,
    setResult,
    updateResultPage,
    updateSortCriteria,
    setExecuting,
    closeTab,
    toggleTableExpanded
  }
})
