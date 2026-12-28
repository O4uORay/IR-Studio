import {
  createNotebookStore,
  NOTEBOOK_STORAGE_KEY,
  type HostAlarmScheduleItem,
  type ActiveAlarmAlert,
  type NotebookStore,
  type NotebookStoreSnapshot,
  type PersistedNotebookState
} from './notebookModel'
import { createAlarmSoundEngine } from './alarmSoundEngine'
import { flushHostUiSettings, safeGetJson, safeSetJson, saveHostUiSettings } from './safeStorage'
import { invoke } from '../bridge'

export { createNotebookStore, type NotebookStore, type NotebookStoreSnapshot }

function persistNotebookState(state: PersistedNotebookState, immediate = false): void {
  safeSetJson(NOTEBOOK_STORAGE_KEY, state)
  saveHostUiSettings({ notebookV1: state as unknown as Record<string, unknown> })
  if (immediate) {
    void flushHostUiSettings().catch(() => {})
  }
}

function syncNotebookAlarmsToHost(items: HostAlarmScheduleItem[]): void {
  if (typeof window === 'undefined' || !window.chrome?.webview) return
  void invoke('syncNotebookAlarms', { alarms: items }).catch(() => {})
}

let storeRef: NotebookStore | null = null

const runtimeAlarmEngine = createAlarmSoundEngine({
  onStateChange: playing => {
    if (!playing) storeRef?.notifySoundStopped()
  }
})

export const notebookStore: NotebookStore = createNotebookStore({
  initialRaw: safeGetJson<unknown>(NOTEBOOK_STORAGE_KEY, null),
  alarmEngine: runtimeAlarmEngine,
  delayed: (()=>{const raw=safeGetJson<{items:ActiveAlarmAlert[]}>('ir.snoozed',{items:[]})
    return Array.isArray(raw.items)?raw.items.filter(a=>a?.snoozed&&Number.isFinite(a.triggerAt)&&typeof a.noteId==='string'&&typeof a.alertKey==='string'):[]
  })(),
  saveDelayed:items=>safeSetJson('ir.snoozed',{items}),
  allowSound:()=>invoke<boolean>('desktopWidgets',{op:'audible'}),
  persist: persistNotebookState,
  syncHostAlarms: syncNotebookAlarmsToHost,
  validateCustomSound: (sound, onResult) => {
    if (!sound.customPath || typeof window === 'undefined' || !window.chrome?.webview) return
    void invoke<{ valid: boolean; url?: string; name?: string }>('resolveAlarmSound', { path: sound.customPath })
      .then(res => onResult(res ?? { valid: false }))
      .catch(() => onResult({ valid: false }))
  },
  validateExternalImages: (paths, onResult) => {
    if (!paths.length || typeof window === 'undefined' || !window.chrome?.webview) return
    void Promise.all(
      paths.map(async path => {
        try {
          const res = await invoke<{ valid: boolean; url?: string; thumbUrl?: string; name?: string }>('resolveNotebookRefImage', { path })
          return [path, res ?? { valid: false }] as const
        } catch {
          return [path, { valid: false }] as const
        }
      })
    ).then(entries => {
      const map: Record<string, { valid: boolean; url?: string; thumbUrl?: string; name?: string }> = {}
      for (const [p, info] of entries) map[p] = info
      onResult(map)
    })
  }
})

storeRef = notebookStore
