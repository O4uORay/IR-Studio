export type NotebookAlarmRepeat = 'none' | 'daily'

export interface NotebookAlarm {
  enabled: boolean
  /** Epoch milliseconds for next scheduled reminder */
  triggerAt: number
  repeat: NotebookAlarmRepeat
  /** Epoch milliseconds when last triggered, used to prevent duplicate firing across restarts */
  lastTriggeredAt?: number
}

export interface NotebookTodoItem {
  doneAt?: number
  id: string
  text: string
  done: boolean
  createdAt: number
  alarm?: NotebookAlarm
}

export interface NotebookImageRef {
  /** Stable deduplication key: `asset:<id>` for library assets, `ext:<normalizedPath>` for external local images */
  id?: string
  /** Positive integer for library assets; omitted for external local images */
  assetId?: number
  /** True when picked directly from local computer without importing into IR library */
  external?: boolean
  path: string
  name: string
  thumbUrl?: string
  url?: string
}

export type NotePiece = { angle?:number; flipX?:boolean; flipY?:boolean; locked?:boolean; id:string; x:number; y:number; width:number } & (
  {kind:'text'; text:string} | {kind:'image'; source:{key:string}; ratio:number}
)

export function readPieces(raw:unknown):NotePiece[] {
  const items:NotePiece[]=[]
  const seen=new Set<string>()
  if(Array.isArray(raw)) for(const p of raw) {
    if(!p || typeof p.id!=='string'|| !/^[a-zA-Z0-9_-]{1,80}$/.test(p.id)||seen.has(p.id)
      || ![p.x,p.y,p.width].every(Number.isFinite)||p.x<0||p.y<0||p.x>100000||p.y>1000000||p.width<48||p.width>4096) continue
    const box={id:p.id,x:p.x,y:p.y,width:p.width,
      ...(p.locked===true?{locked:true}:{}),...(p.flipX===true?{flipX:true}:{}),...(p.flipY===true?{flipY:true}:{}),
      ...(Number.isFinite(p.angle)?{angle:p.angle%360}:{})}
    if(p.kind==='text' && typeof p.text==='string') items.push({...box,kind:'text',text:p.text})
    else if(p.kind==='image' && typeof p.source?.key==='string' && /^(?:[a-f0-9]{32}\.(?:png|jpe?g|webp)|ref:\d{1,6})$/.test(p.source.key)
      && Number.isFinite(p.ratio) && p.ratio>0 && p.ratio<=1000)
      items.push({...box,kind:'image',source:{key:p.source.key},ratio:p.ratio})
    else continue
    seen.add(p.id)
  }
  return items
}

export interface NotebookNote {
  pieces?: NotePiece[]
  /** Preserve explicit privacy markers through hydration and subsequent saves. */
  private?: boolean
  isPrivate?: boolean
  hidden?: boolean
  id: string
  categoryId: string
  title: string
  content: string
  todos: NotebookTodoItem[]
  images: NotebookImageRef[]
  alarm?: NotebookAlarm
  /** Stays true even after clicking "确认" on alarm popup; cleared ONLY when user opens this note page */
  unreadAlert: boolean
  lastTriggeredAt?: number
  lastTriggeredSummary?: string
  autoSortTodos: boolean
  /** Persistent manual ordering index (ascending: first created stays at top, newly created appends to end) */
  order: number
  createdAt: number
  updatedAt: number
}

export interface NotebookCategory {
  id: string
  name: string
  createdAt: number
  updatedAt: number
}

export interface NotebookAlarmSoundConfig {
  mode: 'default' | 'custom'
  customPath?: string
  customName?: string
  customUrl?: string
}

export interface PersistedNotebookState {
  version: 1
  categories: NotebookCategory[]
  notes: NotebookNote[]
  alarmSound: NotebookAlarmSoundConfig
}

export interface ActiveAlarmAlert {
  snoozed?:boolean
  journalDay?: string
  alertKey: string
  noteId: string
  categoryId: string
  todoId?: string
  noteTitle: string
  detailText: string
  triggerAt: number
  triggeredAt: number
}

export interface HostAlarmScheduleItem {
  alarmKey: string
  noteId: string
  categoryId: string
  todoId?: string
  title: string
  detail: string
  triggerAt: number
}

export interface NotebookUnreadStats {
  totalUnread: number
  byCategory: Record<string, number>
  unreadNoteIds: string[]
}

export const DEFAULT_NOTEBOOK_CATEGORY_ID = 'cat-quick-notes'
export const DEFAULT_NOTEBOOK_CATEGORY_NAME = '随手记'
export const NOTEBOOK_STORAGE_KEY = 'ir-studio-notebook-v1'
const DAY_MS = 24 * 60 * 60 * 1000

export function createNotebookId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8)
  return `${prefix}-${Date.now().toString(36)}-${rand}`
}

export function createDefaultNotebookState(now = Date.now()): PersistedNotebookState {
  return {
    version: 1,
    categories: [
      {
        id: DEFAULT_NOTEBOOK_CATEGORY_ID,
        name: DEFAULT_NOTEBOOK_CATEGORY_NAME,
        createdAt: now,
        updatedAt: now
      }
    ],
    notes: [],
    alarmSound: { mode: 'default' }
  }
}

function normalizeAlarm(raw: unknown): NotebookAlarm | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const obj = raw as Record<string, unknown>
  const triggerAt = typeof obj.triggerAt === 'number' && Number.isFinite(obj.triggerAt) && obj.triggerAt > 0
    ? Math.round(obj.triggerAt)
    : 0
  if (!triggerAt) return undefined
  const repeat: NotebookAlarmRepeat = obj.repeat === 'daily' ? 'daily' : 'none'
  const lastTriggeredAt = typeof obj.lastTriggeredAt === 'number' && Number.isFinite(obj.lastTriggeredAt)
    ? Math.round(obj.lastTriggeredAt)
    : undefined
  return {
    enabled: Boolean(obj.enabled),
    triggerAt,
    repeat,
    ...(lastTriggeredAt ? { lastTriggeredAt } : {})
  }
}

function normalizeTodo(raw: unknown, fallbackNow: number): NotebookTodoItem | null {
  if (!raw || typeof raw !== 'object') return null
  const obj = raw as Record<string, unknown>
  const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : createNotebookId('todo')
  const text = typeof obj.text === 'string' ? obj.text : ''
  const createdAt = typeof obj.createdAt === 'number' && Number.isFinite(obj.createdAt) ? obj.createdAt : fallbackNow
  const alarm = normalizeAlarm(obj.alarm)
  return {
    id,
    text,
    done: Boolean(obj.done),
    ...(obj.done && typeof obj.doneAt==="number" && Number.isFinite(obj.doneAt)?{doneAt:obj.doneAt}:{}),
    createdAt,
    ...(alarm ? { alarm } : {})
  }
}

export function normalizeExternalImagePathKey(rawPath: string): string {
  return rawPath.trim().replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase()
}

export function getNotebookImageRefKey(
  ref: Pick<NotebookImageRef, 'id' | 'assetId' | 'path' | 'external'>
): string {
  if (typeof ref.assetId === 'number' && Number.isSafeInteger(ref.assetId) && ref.assetId > 0) {
    return `asset:${ref.assetId}`
  }
  const norm = normalizeExternalImagePathKey(ref.path || '')
  if (norm) return `ext:${norm}`
  return ref.id?.trim() || 'ext:'
}

function normalizeImageRef(raw: unknown): NotebookImageRef | null {
  if (!raw || typeof raw !== 'object') return null
  const obj = raw as Record<string, unknown>
  const assetId = typeof obj.assetId === 'number' && Number.isSafeInteger(obj.assetId) && obj.assetId > 0 ? obj.assetId : undefined
  const path = typeof obj.path === 'string' ? obj.path.trim() : ''
  const name = typeof obj.name === 'string' ? obj.name.trim() : ''
  const isExternal = Boolean(obj.external) || !assetId
  if (!path) return null
  if (!isExternal && !assetId) return null
  const thumbUrl = typeof obj.thumbUrl === 'string' && obj.thumbUrl.trim() ? obj.thumbUrl.trim() : undefined
  const url = typeof obj.url === 'string' && obj.url.trim() ? obj.url.trim() : undefined
  const resolvedName = name || path.split(/[\\/]/).pop() || '参考图'
  const id = getNotebookImageRefKey({ assetId, path, external: isExternal })
  return {
    id,
    ...(assetId ? { assetId } : {}),
    ...(isExternal ? { external: true } : {}),
    path,
    name: resolvedName,
    ...(thumbUrl ? { thumbUrl } : {}),
    ...(url ? { url } : {})
  }
}

export function normalizePersistedNotebookState(raw: unknown, now = Date.now()): PersistedNotebookState {
  if (!raw || typeof raw !== 'object') return createDefaultNotebookState(now)
  const obj = raw as Record<string, unknown>

  const categories: NotebookCategory[] = []
  const catIds = new Set<string>()
  if (Array.isArray(obj.categories)) {
    for (const item of obj.categories) {
      if (!item || typeof item !== 'object') continue
      const c = item as Record<string, unknown>
      const id = typeof c.id === 'string' && c.id.trim() ? c.id.trim() : ''
      const name = typeof c.name === 'string' && c.name.trim() ? c.name.trim().slice(0, 64) : ''
      if (!id || !name || catIds.has(id)) continue
      catIds.add(id)
      categories.push({
        id,
        name,
        createdAt: typeof c.createdAt === 'number' && Number.isFinite(c.createdAt) ? c.createdAt : now,
        updatedAt: typeof c.updatedAt === 'number' && Number.isFinite(c.updatedAt) ? c.updatedAt : now
      })
    }
  }
  if (categories.length === 0) {
    categories.push({
      id: DEFAULT_NOTEBOOK_CATEGORY_ID,
      name: DEFAULT_NOTEBOOK_CATEGORY_NAME,
      createdAt: now,
      updatedAt: now
    })
    catIds.add(DEFAULT_NOTEBOOK_CATEGORY_ID)
  }

  const fallbackCatId = categories[0].id
  const rawNotes: Array<{ note: NotebookNote; hasExplicitOrder: boolean; rawIndex: number }> = []
  const noteIds = new Set<string>()
  if (Array.isArray(obj.notes)) {
    for (let rawIndex = 0; rawIndex < obj.notes.length; rawIndex += 1) {
      const item = obj.notes[rawIndex]
      if (!item || typeof item !== 'object') continue
      const n = item as Record<string, unknown>
      const id = typeof n.id === 'string' && n.id.trim() ? n.id.trim() : ''
      if (!id || noteIds.has(id)) continue
      noteIds.add(id)
      const categoryId = typeof n.categoryId === 'string' && catIds.has(n.categoryId) ? n.categoryId : fallbackCatId
      const createdAt = typeof n.createdAt === 'number' && Number.isFinite(n.createdAt) ? n.createdAt : now
      const updatedAt = typeof n.updatedAt === 'number' && Number.isFinite(n.updatedAt) ? n.updatedAt : createdAt
      const hasExplicitOrder = typeof n.order === 'number' && Number.isFinite(n.order)
      const explicitOrder = hasExplicitOrder ? Math.round(n.order as number) : 0
      const todos = Array.isArray(n.todos)
        ? n.todos.map(t => normalizeTodo(t, createdAt)).filter((t): t is NotebookTodoItem => t !== null)
        : []
      const seenImgKeys = new Set<string>()
      const images: NotebookImageRef[] = []
      if (Array.isArray(n.images)) {
        for (const rawImg of n.images) {
          const normalized = normalizeImageRef(rawImg)
          if (!normalized) continue
          const key = getNotebookImageRefKey(normalized)
          if (seenImgKeys.has(key)) continue
          seenImgKeys.add(key)
          images.push(normalized)
        }
      }
      const alarm = normalizeAlarm(n.alarm)
      rawNotes.push({
        hasExplicitOrder,
        rawIndex,
        note: {
          id,
          categoryId,
          ...(n.private === true ? { private: true } : {}),
          ...(n.isPrivate === true ? { isPrivate: true } : {}),
          ...(n.hidden === true ? { hidden: true } : {}),
          title: typeof n.title === 'string' ? n.title.slice(0, 140) : '',
          content: typeof n.content === 'string' ? n.content : '',
          todos,
          images,
          ...(Array.isArray(n.pieces) ? { pieces: readPieces(n.pieces) } : {}),
          ...(alarm ? { alarm } : {}),
          unreadAlert: Boolean(n.unreadAlert),
          ...(typeof n.lastTriggeredAt === 'number' && Number.isFinite(n.lastTriggeredAt) ? { lastTriggeredAt: n.lastTriggeredAt } : {}),
          ...(typeof n.lastTriggeredSummary === 'string' && n.lastTriggeredSummary.trim() ? { lastTriggeredSummary: n.lastTriggeredSummary.trim() } : {}),
          autoSortTodos: Boolean(n.autoSortTodos),
          order: explicitOrder,
          createdAt,
          updatedAt
        }
      })
    }
  }

  // Backward-compatible order migration: notes missing `order` receive stable ascending orders by createdAt
  const missingOrder = rawNotes.filter(r => !r.hasExplicitOrder)
  if (missingOrder.length > 0) {
    let maxExisting = rawNotes.reduce((max, r) => (r.hasExplicitOrder ? Math.max(max, r.note.order) : max), -1)
    missingOrder
      .sort((a, b) => (a.note.createdAt !== b.note.createdAt ? a.note.createdAt - b.note.createdAt : a.rawIndex - b.rawIndex))
      .forEach(entry => {
        maxExisting += 1
        entry.note.order = maxExisting
      })
  }
  const notes = rawNotes
    .sort((a, b) => (a.note.order !== b.note.order ? a.note.order - b.note.order : a.rawIndex - b.rawIndex))
    .map(r => r.note)

  const rawSound = obj.alarmSound && typeof obj.alarmSound === 'object' ? obj.alarmSound as Record<string, unknown> : null
  const customPath = rawSound && typeof rawSound.customPath === 'string' && rawSound.customPath.trim() ? rawSound.customPath.trim() : undefined
  const customName = rawSound && typeof rawSound.customName === 'string' && rawSound.customName.trim() ? rawSound.customName.trim() : undefined
  const customUrl = rawSound && typeof rawSound.customUrl === 'string' && rawSound.customUrl.trim() ? rawSound.customUrl.trim() : undefined
  const soundMode: 'default' | 'custom' = rawSound?.mode === 'custom' && customPath ? 'custom' : 'default'

  return {
    version: 1,
    categories,
    notes,
    alarmSound: {
      mode: soundMode,
      ...(customPath ? { customPath } : {}),
      ...(customName ? { customName } : {}),
      ...(customUrl ? { customUrl } : {})
    }
  }
}

/**
 * Auto-formats a note's todo list into 3 clean visual tiers:
 * 1) Undone items with active alarm, sorted by nearest triggerAt first
 * 2) Undone items without active alarm (preserving relative order)
 * 3) Done items grouped at the bottom (preserving relative order)
 */
export function autoFormatNotebookTodos(todos: readonly NotebookTodoItem[]): NotebookTodoItem[] {
  const withIndex = todos.map((item, idx) => ({ item, idx }))
  const undoneAlarm: Array<{ item: NotebookTodoItem; idx: number }> = []
  const undonePlain: Array<{ item: NotebookTodoItem; idx: number }> = []
  const doneItems: Array<{ item: NotebookTodoItem; idx: number }> = []

  for (const entry of withIndex) {
    if (entry.item.done) {
      doneItems.push(entry)
    } else if (entry.item.alarm?.enabled && Number.isFinite(entry.item.alarm.triggerAt)) {
      undoneAlarm.push(entry)
    } else {
      undonePlain.push(entry)
    }
  }

  undoneAlarm.sort((a, b) => {
    const diff = (a.item.alarm!.triggerAt) - (b.item.alarm!.triggerAt)
    return diff !== 0 ? diff : a.idx - b.idx
  })

  return [
    ...undoneAlarm.map(e => e.item),
    ...undonePlain.map(e => e.item),
    ...doneItems.map(e => e.item)
  ]
}

export function getNextDailyTriggerAt(currentTriggerAt: number, nowMs: number): number {
  let next = currentTriggerAt + DAY_MS
  while (next <= nowMs) {
    next += DAY_MS
  }
  return next
}

export function buildAlarmKey(noteId: string, todoId: string | undefined, triggerAt: number): string {
  return `${noteId}::${todoId ?? 'note'}::${triggerAt}`
}

export function collectDueAlarms(state: PersistedNotebookState, nowMs: number): ActiveAlarmAlert[] {
  const due: ActiveAlarmAlert[] = []
  for (const note of state.notes) {
    const title = note.title.trim() || '未命名笔记'
    if (note.alarm?.enabled && note.alarm.triggerAt <= nowMs) {
      const alreadyFired = note.alarm.lastTriggeredAt !== undefined && note.alarm.lastTriggeredAt >= note.alarm.triggerAt
      if (!alreadyFired) {
        due.push({
          alertKey: buildAlarmKey(note.id, undefined, note.alarm.triggerAt),
          noteId: note.id,
          categoryId: note.categoryId,
          noteTitle: title,
          detailText: note.content.trim().split(/\r?\n/)[0]?.slice(0, 80) || '笔记定时提醒',
          triggerAt: note.alarm.triggerAt,
          triggeredAt: nowMs
        })
      }
    }
    for (const todo of note.todos) {
      if (todo.done || !todo.alarm?.enabled || todo.alarm.triggerAt > nowMs) continue
      const alreadyFired = todo.alarm.lastTriggeredAt !== undefined && todo.alarm.lastTriggeredAt >= todo.alarm.triggerAt
      if (alreadyFired) continue
      due.push({
        alertKey: buildAlarmKey(note.id, todo.id, todo.alarm.triggerAt),
        noteId: note.id,
        categoryId: note.categoryId,
        todoId: todo.id,
        noteTitle: title,
        detailText: todo.text.trim() || '待办事项提醒',
        triggerAt: todo.alarm.triggerAt,
        triggeredAt: nowMs
      })
    }
  }
  due.sort((a, b) => a.triggerAt - b.triggerAt)
  return due
}

/**
 * Transitions due alarms to triggered state:
 * - Lights up note.unreadAlert = true (propagating to category + sidebar notebook red dots)
 * - Disables one-shot alarms so they never loop-fire after restart
 * - Advances daily repeating alarms to the next future occurrence
 */
export function applyAlarmTriggers(
  state: PersistedNotebookState,
  dueAlerts: readonly ActiveAlarmAlert[],
  nowMs: number
): PersistedNotebookState {
  if (!dueAlerts.length) return state
  const byNote = new Map<string, ActiveAlarmAlert[]>()
  for (const alert of dueAlerts) {
    const list = byNote.get(alert.noteId) ?? []
    list.push(alert)
    byNote.set(alert.noteId, list)
  }

  let changed = false
  const nextNotes = state.notes.map(note => {
    const alerts = byNote.get(note.id)
    if (!alerts || !alerts.length) return note
    changed = true

    let nextAlarm = note.alarm
    const todoAlerts = new Map<string, ActiveAlarmAlert>()
    let summary = note.lastTriggeredSummary

    for (const a of alerts) {
      summary = a.detailText
      if (!a.todoId && nextAlarm && nextAlarm.triggerAt <= nowMs) {
        nextAlarm = nextAlarm.repeat === 'daily'
          ? { ...nextAlarm, enabled: true, triggerAt: getNextDailyTriggerAt(nextAlarm.triggerAt, nowMs), lastTriggeredAt: nowMs }
          : { ...nextAlarm, enabled: false, lastTriggeredAt: nowMs }
      } else if (a.todoId) {
        todoAlerts.set(a.todoId, a)
      }
    }

    const nextTodos = todoAlerts.size > 0
      ? note.todos.map(todo => {
          if (!todoAlerts.has(todo.id) || !todo.alarm) return todo
          const updatedAlarm: NotebookAlarm = todo.alarm.repeat === 'daily'
            ? { ...todo.alarm, enabled: true, triggerAt: getNextDailyTriggerAt(todo.alarm.triggerAt, nowMs), lastTriggeredAt: nowMs }
            : { ...todo.alarm, enabled: false, lastTriggeredAt: nowMs }
          return { ...todo, alarm: updatedAlarm }
        })
      : note.todos

    return {
      ...note,
      alarm: nextAlarm,
      todos: note.autoSortTodos ? autoFormatNotebookTodos(nextTodos) : nextTodos,
      unreadAlert: true,
      lastTriggeredAt: nowMs,
      lastTriggeredSummary: summary
    }
  })

  return changed ? { ...state, notes: nextNotes } : state
}

/**
 * Clears unread red dot ONLY when the user explicitly opens and views the note page.
 */
export function markNoteAlertRead(state: PersistedNotebookState, noteId: string): PersistedNotebookState {
  const target = state.notes.find(n => n.id === noteId)
  if (!target || !target.unreadAlert) return state
  return {
    ...state,
    notes: state.notes.map(n => (n.id === noteId ? { ...n, unreadAlert: false } : n))
  }
}

export function getNotebookUnreadStats(state: PersistedNotebookState): NotebookUnreadStats {
  const byCategory: Record<string, number> = {}
  const unreadNoteIds: string[] = []
  let totalUnread = 0
  for (const note of state.notes) {
    if (!note.unreadAlert) continue
    totalUnread += 1
    unreadNoteIds.push(note.id)
    byCategory[note.categoryId] = (byCategory[note.categoryId] ?? 0) + 1
  }
  return { totalUnread, byCategory, unreadNoteIds }
}

export function getNearestNoteAlarm(note: NotebookNote): number | null {
  let nearest: number | null = null
  if (note.alarm?.enabled && Number.isFinite(note.alarm.triggerAt)) {
    nearest = note.alarm.triggerAt
  }
  for (const todo of note.todos) {
    if (!todo.done && todo.alarm?.enabled && Number.isFinite(todo.alarm.triggerAt)) {
      if (nearest === null || todo.alarm.triggerAt < nearest) {
        nearest = todo.alarm.triggerAt
      }
    }
  }
  return nearest
}

export function collectScheduledHostAlarms(state: PersistedNotebookState): HostAlarmScheduleItem[] {
  const list: HostAlarmScheduleItem[] = []
  for (const note of state.notes) {
    const title = note.title.trim() || '未命名笔记'
    if (note.alarm?.enabled && Number.isFinite(note.alarm.triggerAt)) {
      list.push({
        alarmKey: buildAlarmKey(note.id, undefined, note.alarm.triggerAt),
        noteId: note.id,
        categoryId: note.categoryId,
        title,
        detail: note.content.trim().split(/\r?\n/)[0]?.slice(0, 80) || '笔记定时提醒',
        triggerAt: note.alarm.triggerAt
      })
    }
    for (const todo of note.todos) {
      if (todo.done || !todo.alarm?.enabled || !Number.isFinite(todo.alarm.triggerAt)) continue
      list.push({
        alarmKey: buildAlarmKey(note.id, todo.id, todo.alarm.triggerAt),
        noteId: note.id,
        categoryId: note.categoryId,
        todoId: todo.id,
        title,
        detail: todo.text.trim() || '待办事项提醒',
        triggerAt: todo.alarm.triggerAt
      })
    }
  }
  list.sort((a, b) => a.triggerAt - b.triggerAt)
  return list
}

export function formatAlarmDateTime(epochMs: number): string {
  const d = new Date(epochMs)
  if (Number.isNaN(d.getTime())) return ''
  const yyyy = d.getFullYear()
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const mi = String(d.getMinutes()).padStart(2, '0')
  return `${yyyy}-${mm}-${dd} ${hh}:${mi}`
}

export function toDateTimeLocalValue(epochMs: number): string {
  const d = new Date(epochMs)
  if (Number.isNaN(d.getTime())) return ''
  const yyyy = d.getFullYear()
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const mi = String(d.getMinutes()).padStart(2, '0')
  return `${yyyy}-${mm}-${dd}T${hh}:${mi}`
}

export function parseDateTimeLocalValue(value: string): number | null {
  if (!value || !value.trim()) return null
  const ms = new Date(value.trim()).getTime()
  return Number.isFinite(ms) && ms > 0 ? ms : null
}

export interface NotebookAlarmPlayer {
  start: (config?: NotebookAlarmSoundConfig) => Promise<'default' | 'custom'> | void
  stop: () => void
  isPlaying?: () => boolean
}

export interface NotebookStoreSnapshot {
  state: PersistedNotebookState
  unread: NotebookUnreadStats
  selectedCategoryId: string
  selectedNoteId: string | null
  activeAlerts: ActiveAlarmAlert[]
  isRinging: boolean
  isPreviewingSound: boolean
  workspaceVisible: boolean
}

export interface NotebookStoreDeps {
  delayed?:ActiveAlarmAlert[]
  saveDelayed?:(items:ActiveAlarmAlert[])=>void
  allowSound?:()=>Promise<boolean>
  initialRaw?: unknown
  alarmEngine?: NotebookAlarmPlayer
  persist?: (state: PersistedNotebookState, immediate?: boolean) => void
  syncHostAlarms?: (items: HostAlarmScheduleItem[]) => void
  validateCustomSound?: (
    sound: NotebookAlarmSoundConfig,
    onResult: (res: { valid: boolean; url?: string; name?: string } | null) => void
  ) => void
  validateExternalImages?: (
    paths: readonly string[],
    onResult: (resolved: Record<string, { valid: boolean; url?: string; thumbUrl?: string; name?: string }>) => void
  ) => void
  now?: () => number
}

export interface NotebookStore {
  getSnapshot: () => NotebookStoreSnapshot
  subscribe: (listener: () => void) => () => void
  hydrateFromHost: (raw: unknown) => void
  acceptImportedNotes: (state: PersistedNotebookState, first: NotebookNote) => void
  setWorkspaceVisible: (visible: boolean) => void
  selectCategory: (categoryId: string) => void
  openNote: (noteId: string | null, opts?: { markRead?: boolean }) => void
  closeNote: () => void
  createCategory: (name: string) => string
  renameCategory: (categoryId: string, name: string) => void
  deleteCategory: (categoryId: string) => void
  createNote: (categoryId?: string, initial?: { title?: string; content?: string; open?: boolean }) => string
  updateNote: (noteId: string, patch: Partial<Pick<NotebookNote, 'title' | 'content' | 'images' | 'pieces' | 'alarm' | 'autoSortTodos'>>) => void
  reorderNotes: (orderedNoteIds: readonly string[]) => void
  deleteNote: (noteId: string) => void
  addTodo: (noteId: string, text: string, alarm?: NotebookAlarm) => string | null
  addTodosBatch: (noteId: string, texts: readonly string[]) => number
  toggleTodo: (noteId: string, todoId: string) => void
  updateTodo: (noteId: string, todoId: string, patch: { text?: string; alarm?: NotebookAlarm | undefined }) => void
  deleteTodo: (noteId: string, todoId: string) => void
  autoFormatTodos: (noteId: string) => void
  attachImage: (noteId: string, img: NotebookImageRef) => void
  attachImagesBatch: (noteId: string, imgs: readonly NotebookImageRef[]) => number
  detachImage: (noteId: string, refKeyOrAssetId: string | number) => void
  setAlarmSound: (sound: NotebookAlarmSoundConfig) => void
  previewAlarmSound: () => Promise<void>
  stopPreviewAlarmSound: () => void
  checkDueAlarms: (nowMs?: number) => ActiveAlarmAlert[]
  handleHostAlarmTriggered: (payload: { noteId?: string; todoId?: string; triggerAt?: number }) => void
  setJournalSchedule: (items: HostAlarmScheduleItem[], tick: (now: number) => void) => void
  receiveJournalAlerts: (items: ActiveAlarmAlert[]) => void
  dismissAlarm: (key:string, minutes?:number) => void
  cancelJournalAlerts: (id:string, day?:string) => void
  confirmActiveAlerts: () => void
  inspectActiveAlert: (alert: ActiveAlarmAlert) => void
  startTicker: () => void
  stopTicker: () => void
  notifySoundStopped: () => void
}

const NOOP_ALARM_PLAYER: NotebookAlarmPlayer = {
  start: () => 'default' as unknown as Promise<'default' | 'custom'>,
  stop: () => {}
}

export function createNotebookStore(deps: NotebookStoreDeps = {}): NotebookStore {
  const nowFn = deps.now ?? (() => Date.now())
  const persistFn = deps.persist ?? (() => {})
  let journalSchedule: HostAlarmScheduleItem[] = []
  let journalTick: ((now: number) => void) | undefined
  let delayed=deps.delayed??[]
  const syncHostAlarmsFn = (notes: HostAlarmScheduleItem[]) => {
    const extra=delayed.map(a=>({alarmKey:a.alertKey,noteId:'delay:'+a.noteId,categoryId:a.categoryId,
      title:a.noteTitle,detail:a.detailText,triggerAt:a.triggerAt}))
    refreshTicker(notes.length + journalSchedule.length + extra.length > 0)
    deps.syncHostAlarms?.([...notes,...journalSchedule,...extra].sort((a,b)=>a.triggerAt-b.triggerAt))
  }
  const alarmEngine = deps.alarmEngine ?? NOOP_ALARM_PLAYER

  let snapshot: NotebookStoreSnapshot
  const listeners = new Set<() => void>()
  let tickerEnabled = false
  let tickerId: ReturnType<typeof setInterval> | null = null
  let midnight: ReturnType<typeof setTimeout> | undefined
  const seenAlertKeys = new Set<string>()

  const initialState = normalizePersistedNotebookState(deps.initialRaw ?? null, nowFn())
  const initialCategoryId = initialState.categories[0].id

  snapshot = {
    state: initialState,
    unread: getNotebookUnreadStats(initialState),
    selectedCategoryId: initialCategoryId,
    selectedNoteId: null,
    activeAlerts: [],
    isRinging: false,
    isPreviewingSound: false,
    workspaceVisible: false
  }

  const emit = () => {
    for (const fn of listeners) fn()
  }

  const updateSnapshot = (patch: Partial<NotebookStoreSnapshot>) => {
    const nextState = patch.state ?? snapshot.state
    const nextUnread = patch.state ? getNotebookUnreadStats(nextState) : snapshot.unread
    snapshot = {
      ...snapshot,
      ...patch,
      state: nextState,
      unread: nextUnread
    }
    emit()
  }

  const commitState = (nextState: PersistedNotebookState, opts?: { immediate?: boolean; extra?: Partial<NotebookStoreSnapshot> }) => {
    updateSnapshot({ state: nextState, ...(opts?.extra ?? {}) })
    persistFn(nextState, Boolean(opts?.immediate))
    syncHostAlarmsFn(collectScheduledHostAlarms(nextState))
  }

  const hydrateFromHost = (raw: unknown) => {
    const hydrated = normalizePersistedNotebookState(raw, nowFn())
    const validCat = hydrated.categories.some(c => c.id === snapshot.selectedCategoryId)
      ? snapshot.selectedCategoryId
      : hydrated.categories[0].id
    const validNote = snapshot.selectedNoteId && hydrated.notes.some(n => n.id === snapshot.selectedNoteId && n.categoryId === validCat && !n.unreadAlert)
      ? snapshot.selectedNoteId
      : null

    updateSnapshot({
      state: hydrated,
      selectedCategoryId: validCat,
      selectedNoteId: validNote
    })
    if (hydrated.alarmSound.mode === 'custom' && hydrated.alarmSound.customPath && deps.validateCustomSound) {
      const expectedPath = hydrated.alarmSound.customPath
      deps.validateCustomSound(hydrated.alarmSound, res => {
        const cur = snapshot.state
        if (cur.alarmSound.customPath !== expectedPath) return
        if (!res?.valid) {
          updateSnapshot({
            state: { ...cur, alarmSound: { ...cur.alarmSound, customUrl: undefined } }
          })
        } else if (res.url && res.url !== cur.alarmSound.customUrl) {
          updateSnapshot({
            state: { ...cur, alarmSound: { ...cur.alarmSound, customUrl: res.url, customName: res.name ?? cur.alarmSound.customName } }
          })
        }
      })
    }
    if (deps.validateExternalImages) {
      const extPaths = new Set<string>()
      for (const note of hydrated.notes) {
        for (const img of note.images) {
          if (img.external && img.path) extPaths.add(img.path)
        }
      }
      if (extPaths.size > 0) {
        deps.validateExternalImages(Array.from(extPaths), resolvedMap => {
          const cur = snapshot.state
          let changed = false
          const nextNotes = cur.notes.map(note => {
            if (!note.images.some(img => img.external)) return note
            let noteChanged = false
            const nextImgs = note.images.map(img => {
              if (!img.external) return img
              const info = resolvedMap[img.path] ?? resolvedMap[normalizeExternalImagePathKey(img.path)]
              if (!info?.valid) return img
              const nextUrl = info.url ?? img.url
              const nextThumb = info.thumbUrl ?? img.thumbUrl
              const nextName = img.name.trim() || info.name || img.name
              if (nextUrl === img.url && nextThumb === img.thumbUrl && nextName === img.name) return img
              noteChanged = true
              return { ...img, url: nextUrl, thumbUrl: nextThumb, name: nextName }
            })
            if (!noteChanged) return note
            changed = true
            return { ...note, images: nextImgs }
          })
          if (changed) {
            updateSnapshot({ state: { ...cur, notes: nextNotes } })
          }
        })
      }
    }
    syncHostAlarmsFn(collectScheduledHostAlarms(hydrated))
  }

  const setWorkspaceVisible = (visible: boolean) => {
    if (snapshot.workspaceVisible === visible) return
    if (visible && snapshot.selectedNoteId) {
      const current = snapshot.state.notes.find(n => n.id === snapshot.selectedNoteId)
      if (current?.unreadAlert) {
        const fallback = snapshot.state.notes
          .filter(n => n.categoryId === snapshot.selectedCategoryId && !n.unreadAlert)
          .sort((a, b) => b.updatedAt - a.updatedAt)[0] ?? null
        updateSnapshot({ workspaceVisible: true, selectedNoteId: fallback?.id ?? null })
        return
      }
    }
    updateSnapshot({ workspaceVisible: visible })
  }

  const selectCategory = (categoryId: string) => {
    const exists = snapshot.state.categories.some(c => c.id === categoryId)
    if (!exists) return
    // Enter category on the outer loose-leaf card wall by default (selectedNoteId = null)
    updateSnapshot({ selectedCategoryId: categoryId, selectedNoteId: null })
  }

  const closeNote = () => {
    if (snapshot.selectedNoteId !== null) {
      updateSnapshot({ selectedNoteId: null })
    }
  }

  const openNote = (noteId: string | null, opts?: { markRead?: boolean }) => {
    if (!noteId) {
      updateSnapshot({ selectedNoteId: null })
      return
    }
    const target = snapshot.state.notes.find(n => n.id === noteId)
    if (!target) return
    const shouldMarkRead = opts?.markRead ?? snapshot.workspaceVisible
    if (shouldMarkRead && target.unreadAlert) {
      const next = markNoteAlertRead(snapshot.state, noteId)
      commitState(next, {
        immediate: true,
        extra: { selectedCategoryId: target.categoryId, selectedNoteId: noteId }
      })
      return
    }
    updateSnapshot({ selectedCategoryId: target.categoryId, selectedNoteId: noteId })
  }

  const createCategory = (rawName: string): string => {
    const name = rawName.trim().slice(0, 64)
    if (!name) return snapshot.selectedCategoryId
    const now = nowFn()
    const id = createNotebookId('cat')
    const nextState: PersistedNotebookState = {
      ...snapshot.state,
      categories: [...snapshot.state.categories, { id, name, createdAt: now, updatedAt: now }]
    }
    commitState(nextState, { immediate: true, extra: { selectedCategoryId: id, selectedNoteId: null } })
    return id
  }

  const renameCategory = (categoryId: string, rawName: string) => {
    const name = rawName.trim().slice(0, 64)
    if (!name) return
    const now = nowFn()
    const nextState: PersistedNotebookState = {
      ...snapshot.state,
      categories: snapshot.state.categories.map(c => (c.id === categoryId ? { ...c, name, updatedAt: now } : c))
    }
    commitState(nextState, { immediate: true })
  }

  const deleteCategory = (categoryId: string) => {
    discardAlerts(a=>a.categoryId===categoryId)
    const remainingCats = snapshot.state.categories.filter(c => c.id !== categoryId)
    const now = nowFn()
    const categories = remainingCats.length > 0 ? remainingCats : createDefaultNotebookState(now).categories
    const nextNotes = snapshot.state.notes.filter(n => n.categoryId !== categoryId)
    const nextSelectedCat = snapshot.selectedCategoryId === categoryId ? categories[0].id : snapshot.selectedCategoryId
    const nextSelectedNote = nextNotes.some(n => n.id === snapshot.selectedNoteId)
      ? snapshot.selectedNoteId
      : (nextNotes.find(n => n.categoryId === nextSelectedCat && !n.unreadAlert)?.id ?? null)
    const nextAlerts = snapshot.activeAlerts.filter(a => a.categoryId !== categoryId)
    commitState(
      { ...snapshot.state, categories, notes: nextNotes },
      {
        immediate: true,
        extra: { selectedCategoryId: nextSelectedCat, selectedNoteId: nextSelectedNote, activeAlerts: nextAlerts }
      }
    )
  }

  const createNote = (categoryId?: string, initial?: { title?: string; content?: string; open?: boolean }): string => {
    const targetCat = categoryId && snapshot.state.categories.some(c => c.id === categoryId)
      ? categoryId
      : snapshot.selectedCategoryId
    const now = nowFn()
    const id = createNotebookId('note')
    const maxOrder = snapshot.state.notes.reduce((m, n) => Math.max(m, n.order), -1)
    const note: NotebookNote = {
      id,
      categoryId: targetCat,
      title: initial?.title ?? '',
      content: initial?.content ?? '',
      todos: [],
      images: [],
      unreadAlert: false,
      autoSortTodos: false,
      order: maxOrder + 1,
      createdAt: now,
      updatedAt: now
    }
    const shouldOpen = initial?.open !== false
    commitState(
      { ...snapshot.state, notes: [...snapshot.state.notes, note] },
      {
        immediate: true,
        extra: shouldOpen ? { selectedCategoryId:targetCat, selectedNoteId:id } : {}
      }
    )
    return id
  }

  const reorderNotes = (orderedNoteIds: readonly string[]) => {
    if (orderedNoteIds.length < 2) return
    const targetSet = new Set(orderedNoteIds)
    const matching = snapshot.state.notes.filter(n => targetSet.has(n.id))
    if (matching.length < 2) return

    // Preserve the exact numeric order slots occupied by these notes so other categories stay untouched
    const existingSlots = matching.map(n => n.order).sort((a, b) => a - b)
    const uniqueSlots: number[] = []
    for (const slot of existingSlots) {
      if (uniqueSlots.length === 0 || slot > uniqueSlots[uniqueSlots.length - 1]) {
        uniqueSlots.push(slot)
      } else {
        uniqueSlots.push(uniqueSlots[uniqueSlots.length - 1] + 1)
      }
    }

    const slotById = new Map<string, number>()
    let cursor = 0
    for (const id of orderedNoteIds) {
      if (!slotById.has(id) && matching.some(n => n.id === id)) {
        slotById.set(id, uniqueSlots[cursor] ?? (uniqueSlots[uniqueSlots.length - 1] + 1))
        cursor += 1
      }
    }

    let changed = false
    const nextNotes = snapshot.state.notes
      .map(note => {
        const nextOrder = slotById.get(note.id)
        if (nextOrder === undefined || nextOrder === note.order) return note
        changed = true
        return { ...note, order: nextOrder }
      })
      .sort((a, b) => a.order - b.order)

    if (!changed) return
    commitState({ ...snapshot.state, notes: nextNotes }, { immediate: true })
  }

  const updateNote = (
    noteId: string,
    patch: Partial<Pick<NotebookNote, 'title' | 'content' | 'images' | 'pieces' | 'alarm' | 'autoSortTodos'>>
  ) => {
    const now = nowFn()
    if('alarm' in patch)discardAlerts(a=>a.noteId===noteId&&!a.todoId)
    let found = false
    const nextNotes = snapshot.state.notes.map(note => {
      if (note.id !== noteId) return note
      found = true
      const nextAutoSort = patch.autoSortTodos !== undefined ? patch.autoSortTodos : note.autoSortTodos
      const nextTodos = nextAutoSort ? autoFormatNotebookTodos(note.todos) : note.todos
      const updated: NotebookNote = {
        ...note,
        ...patch,
        autoSortTodos: nextAutoSort,
        todos: nextTodos,
        updatedAt: now
      }
      if ('alarm' in patch && !patch.alarm) delete updated.alarm
      return updated
    })
    if (!found) return
    commitState({ ...snapshot.state, notes: nextNotes }, { immediate: 'alarm' in patch })
  }

  const deleteNote = (noteId: string) => {
    discardAlerts(a=>a.noteId===noteId)
    if (!snapshot.state.notes.some(n => n.id === noteId)) return
    const nextNotes = snapshot.state.notes.filter(n => n.id !== noteId)
    const nextSelectedNote = snapshot.selectedNoteId === noteId ? null : snapshot.selectedNoteId
    const nextAlerts = snapshot.activeAlerts.filter(a => a.noteId !== noteId)
    const shouldStopRing = snapshot.isRinging && nextAlerts.length === 0
    if (shouldStopRing) {
      alarmEngine.stop()
    }
    commitState(
      { ...snapshot.state, notes: nextNotes },
      {
        immediate: true,
        extra: {
          selectedNoteId: nextSelectedNote,
          activeAlerts: nextAlerts,
          ...(shouldStopRing ? { isRinging: false } : {})
        }
      }
    )
  }

  const addTodo = (noteId: string, rawText: string, alarm?: NotebookAlarm): string | null => {
    const text = rawText.trim()
    if (!text) return null
    const now = nowFn()
    const todoId = createNotebookId('todo')
    let found = false
    const nextNotes = snapshot.state.notes.map(note => {
      if (note.id !== noteId) return note
      found = true
      const nextList = [
        ...note.todos,
        { id: todoId, text, done: false, createdAt: now, ...(alarm ? { alarm } : {}) }
      ]
      return {
        ...note,
        todos: note.autoSortTodos ? autoFormatNotebookTodos(nextList) : nextList,
        updatedAt: now
      }
    })
    if (!found) return null
    commitState({ ...snapshot.state, notes: nextNotes }, { immediate: Boolean(alarm) })
    return todoId
  }

  const addTodosBatch = (noteId: string, texts: readonly string[]): number => {
    const cleaned = texts.map(t => t.trim()).filter(Boolean)
    if (!cleaned.length) return 0
    const now = nowFn()
    let added = 0
    const nextNotes = snapshot.state.notes.map(note => {
      if (note.id !== noteId) return note
      const existingKeys = new Set(note.todos.map(t => t.text.trim().toLowerCase()))
      const fresh: NotebookTodoItem[] = []
      for (let i = 0; i < cleaned.length; i += 1) {
        const text = cleaned[i]
        const key = text.toLowerCase()
        if (existingKeys.has(key)) continue
        existingKeys.add(key)
        fresh.push({ id: createNotebookId(`todo${i}`), text, done: false, createdAt: now + i })
      }
      if (!fresh.length) return note
      added = fresh.length
      const merged = [...note.todos, ...fresh]
      return {
        ...note,
        todos: autoFormatNotebookTodos(merged),
        updatedAt: now
      }
    })
    if (added > 0) commitState({ ...snapshot.state, notes: nextNotes }, { immediate: true })
    return added
  }

  const toggleTodo = (noteId: string, todoId: string) => {
    const now = nowFn()
    const nextNotes = snapshot.state.notes.map(note => {
      if (note.id !== noteId) return note
      const toggled = note.todos.map(t => (t.id === todoId ? { ...t, done: !t.done,doneAt:t.done?undefined:now } : t))
      return { ...note, todos: note.autoSortTodos ? autoFormatNotebookTodos(toggled) : toggled, updatedAt: now }
    })
    commitState({ ...snapshot.state, notes: nextNotes })
    if(nextNotes.find(n=>n.id===noteId)?.todos.find(t=>t.id===todoId)?.done)
      discardAlerts(a=>a.noteId===noteId&&a.todoId===todoId)
  }

  const updateTodo = (noteId: string, todoId: string, patch: { text?: string; alarm?: NotebookAlarm | undefined }) => {
    if('alarm' in patch)discardAlerts(a=>a.noteId===noteId&&a.todoId===todoId)
    const now = nowFn()
    const nextNotes = snapshot.state.notes.map(note => {
      if (note.id !== noteId) return note
      const updated = note.todos.map(t => {
        if (t.id !== todoId) return t
        const next = { ...t }
        if (patch.text !== undefined) next.text = patch.text
        if ('alarm' in patch) {
          if (patch.alarm) next.alarm = patch.alarm
          else delete next.alarm
        }
        return next
      })
      return { ...note, todos: note.autoSortTodos ? autoFormatNotebookTodos(updated) : updated, updatedAt: now }
    })
    commitState({ ...snapshot.state, notes: nextNotes }, { immediate: 'alarm' in patch })
  }

  const deleteTodo = (noteId: string, todoId: string) => {
    discardAlerts(a=>a.noteId===noteId&&a.todoId===todoId)
    const now = nowFn()
    const nextNotes = snapshot.state.notes.map(note => {
      if (note.id !== noteId) return note
      return { ...note, todos: note.todos.filter(t => t.id !== todoId), updatedAt: now }
    })
    commitState({ ...snapshot.state, notes: nextNotes })
  }

  const autoFormatTodos = (noteId: string) => {
    const now = nowFn()
    const nextNotes = snapshot.state.notes.map(note => {
      if (note.id !== noteId) return note
      return { ...note, todos: autoFormatNotebookTodos(note.todos), updatedAt: now }
    })
    commitState({ ...snapshot.state, notes: nextNotes })
  }

  const attachImage = (noteId: string, img: NotebookImageRef) => {
    const normalized = normalizeImageRef(img)
    if (!normalized) return
    const targetKey = getNotebookImageRefKey(normalized)
    const now = nowFn()
    let changed = false
    const nextNotes = snapshot.state.notes.map(note => {
      if (note.id !== noteId) return note
      if (note.images.some(existing => getNotebookImageRefKey(existing) === targetKey)) return note
      changed = true
      return { ...note, images: [...note.images, normalized], updatedAt: now }
    })
    if (changed) commitState({ ...snapshot.state, notes: nextNotes }, { immediate: true })
  }

  const attachImagesBatch = (noteId: string, imgs: readonly NotebookImageRef[]): number => {
    if (!imgs.length) return 0
    const now = nowFn()
    let added = 0
    const nextNotes = snapshot.state.notes.map(note => {
      if (note.id !== noteId) return note
      const existingKeys = new Set(note.images.map(i => getNotebookImageRefKey(i)))
      const fresh: NotebookImageRef[] = []
      for (const rawImg of imgs) {
        const normalized = normalizeImageRef(rawImg)
        if (!normalized) continue
        const key = getNotebookImageRefKey(normalized)
        if (existingKeys.has(key)) continue
        existingKeys.add(key)
        fresh.push(normalized)
      }
      if (!fresh.length) return note
      added = fresh.length
      return { ...note, images: [...note.images, ...fresh], updatedAt: now }
    })
    if (added > 0) commitState({ ...snapshot.state, notes: nextNotes }, { immediate: true })
    return added
  }

  const detachImage = (noteId: string, refKeyOrAssetId: string | number) => {
    const targetKey = typeof refKeyOrAssetId === 'number'
      ? `asset:${refKeyOrAssetId}`
      : (refKeyOrAssetId.startsWith('asset:') || refKeyOrAssetId.startsWith('ext:')
          ? refKeyOrAssetId
          : `ext:${normalizeExternalImagePathKey(refKeyOrAssetId)}`)
    const now = nowFn()
    let changed = false
    const nextNotes = snapshot.state.notes.map(note => {
      if (note.id !== noteId) return note
      const filtered = note.images.filter(img => getNotebookImageRefKey(img) !== targetKey)
      if (filtered.length === note.images.length) return note
      changed = true
      const pieces = note.pieces?.flatMap(p=>{
        if(p.kind!=='image'||!p.source.key.startsWith('ref:'))return [p]
        const index=filtered.indexOf(note.images[Number(p.source.key.slice(4))])
        return index<0?[]:[{...p,source:{key:'ref:'+index}}]
      })
      return { ...note, images: filtered, pieces, updatedAt: now }
    })
    if (changed) commitState({ ...snapshot.state, notes: nextNotes }, { immediate: true })
  }

  const setAlarmSound = (sound: NotebookAlarmSoundConfig) => {
    commitState({ ...snapshot.state, alarmSound: sound }, { immediate: true })
  }

  const previewAlarmSound = async () => {
    updateSnapshot({ isPreviewingSound: true, isRinging: false })
    await alarmEngine.start(snapshot.state.alarmSound)
  }

  const stopPreviewAlarmSound = () => {
    alarmEngine.stop()
    updateSnapshot({ isPreviewingSound: false })
  }

  function discardAlerts(matches:(a:ActiveAlarmAlert)=>boolean){
    if(delayed.some(matches)){
      delayed=delayed.filter(a=>!matches(a))
      deps.saveDelayed?.(delayed)
      syncHostAlarmsFn(collectScheduledHostAlarms(snapshot.state))
    }
    const remaining=snapshot.activeAlerts.filter(a=>!matches(a))
    if(remaining.length===snapshot.activeAlerts.length)return
    if(!remaining.length)alarmEngine.stop()
    updateSnapshot({activeAlerts:remaining,...(!remaining.length?{isRinging:false}:{})})
  }
  function dismissAlarm(key:string,minutes=0){
    const alert=snapshot.activeAlerts.find(a=>a.alertKey===key)
    if(!alert)return
    discardAlerts(a=>a.alertKey===key)
    if(Number.isInteger(minutes)&&minutes>0&&minutes<=1440){
      const triggerAt=nowFn()+minutes*60000
      delayed.push({...alert,snoozed:true,triggerAt,alertKey:'later:'+alert.noteId+':'+(alert.todoId??'')+':'+triggerAt})
      deps.saveDelayed?.(delayed)
      syncHostAlarmsFn(collectScheduledHostAlarms(snapshot.state))
    }
  }
  const fireAlerts = (due: ActiveAlarmAlert[], nowMs: number): ActiveAlarmAlert[] => {
    const fresh = due.filter(a => !seenAlertKeys.has(a.alertKey))
    if (!fresh.length) return []
    fresh.forEach(a => seenAlertKeys.add(a.alertKey))

    const notes = fresh.filter(a => !a.journalDay && !a.snoozed)
    const nextState = notes.length ? applyAlarmTriggers(snapshot.state, notes, nowMs) : snapshot.state
    const mergedAlerts = [...snapshot.activeAlerts]
    for (const alert of fresh) {
      if (!mergedAlerts.some(existing => existing.alertKey === alert.alertKey)) {
        mergedAlerts.push(alert)
      }
    }

    const ring=!snapshot.isRinging
    const extra = { activeAlerts: mergedAlerts, isRinging: true, isPreviewingSound: false }
    if (notes.length) commitState(nextState, { immediate: true, extra })
    else updateSnapshot(extra)

    if(ring){
      const play=(allowed:boolean)=>{
        if(!snapshot.isRinging||!snapshot.activeAlerts.length)return
        if(allowed)void alarmEngine.start(nextState.alarmSound)
        else updateSnapshot({isRinging:false})
      }
      if(deps.allowSound)void deps.allowSound().then(play,()=>play(true))
      else play(true)
    }
    return fresh
  }

  const checkDueAlarms = (overrideNowMs?: number): ActiveAlarmAlert[] => {
    const nowMs = overrideNowMs ?? nowFn()
    journalTick?.(nowMs)
    const due = collectDueAlarms(snapshot.state, nowMs)
    if(delayed.some(a=>a.triggerAt<=nowMs)){
      for(const a of delayed)if(a.triggerAt<=nowMs)due.push({...a,triggeredAt:nowMs})
      delayed=delayed.filter(a=>a.triggerAt>nowMs)
      deps.saveDelayed?.(delayed)
      syncHostAlarmsFn(collectScheduledHostAlarms(snapshot.state))
    }
    if (!due.length) return []
    return fireAlerts(due, nowMs)
  }

  const handleHostAlarmTriggered = (payload: { noteId?: string; todoId?: string; triggerAt?: number }) => {
    const nowMs = Math.max(nowFn(), payload.triggerAt ?? 0)
    if(payload.noteId?.startsWith('delay:')){checkDueAlarms(nowMs);return}
    if (payload.noteId?.startsWith('journal:')) {
      journalTick?.(nowMs)
      return
    }
    const due = collectDueAlarms(snapshot.state, nowMs)
    if (due.length > 0) {
      fireAlerts(due, nowMs)
      return
    }
    if (!payload.noteId) return
    const note = snapshot.state.notes.find(n => n.id === payload.noteId)
    if (!note) return
    const triggerAt = payload.triggerAt ?? nowMs
    const todo = payload.todoId ? note.todos.find(t => t.id === payload.todoId) : undefined
    const current=payload.todoId?todo?.alarm:note.alarm
    if(todo?.done||!current?.enabled||current.triggerAt!==triggerAt)return
    fireAlerts([{
      alertKey: buildAlarmKey(note.id, payload.todoId, triggerAt),
      noteId: note.id,
      categoryId: note.categoryId,
      todoId: payload.todoId,
      noteTitle: note.title.trim() || '未命名笔记',
      detailText: todo?.text.trim() || note.content.trim().split(/\r?\n/)[0]?.slice(0, 80) || '笔记定时提醒',
      triggerAt,
      triggeredAt: nowMs
    }], nowMs)
  }

  const confirmActiveAlerts = () => {
    alarmEngine.stop()
    updateSnapshot({ activeAlerts: [], isRinging: false, isPreviewingSound: false })
  }

  const inspectActiveAlert = (alert: ActiveAlarmAlert) => {
    alarmEngine.stop()
    if (alert.journalDay) {
      updateSnapshot({ activeAlerts: snapshot.activeAlerts.filter(a=>a.alertKey!==alert.alertKey),
        isRinging:false, isPreviewingSound:false })
      return
    }
    const remaining = snapshot.activeAlerts.filter(a => a.noteId !== alert.noteId)
    const nextState = markNoteAlertRead(snapshot.state, alert.noteId)
    commitState(nextState, {
      immediate: true,
      extra: {
        activeAlerts: remaining,
        isRinging: false,
        isPreviewingSound: false,
        workspaceVisible: true,
        selectedCategoryId: alert.categoryId,
        selectedNoteId: alert.noteId
      }
    })
  }

  // Alarms are independent of window visibility. Keep the original one-second
  // cadence whenever any note, todo, journal or snooze is pending. An empty
  // journal still needs a local-day rollover, not a per-second scan of all notes.
  function refreshTicker(hasAlarms: boolean) {
    if (tickerEnabled && hasAlarms) {
      if (midnight !== undefined) { clearTimeout(midnight); midnight = undefined }
      if (tickerId === null) tickerId = setInterval(() => { checkDueAlarms() }, 1000)
      return
    }
    if (tickerId !== null) { clearInterval(tickerId); tickerId = null }
    if (tickerEnabled && journalTick && midnight === undefined) {
      const now = nowFn()
      const next = new Date(now)
      next.setHours(24, 0, 0, 0)
      midnight = setTimeout(onCalendarWake, Math.max(1, next.getTime() - now))
    }
  }
  function onCalendarWake() {
    if (!tickerEnabled || !journalTick || tickerId !== null) return
    if (midnight !== undefined) { clearTimeout(midnight); midnight = undefined }
    journalTick(nowFn())
    if (tickerId === null) refreshTicker(false)
  }
  const startTicker = () => {
    if (tickerEnabled) return
    tickerEnabled = true
    if (typeof window !== 'undefined') window.addEventListener('focus', onCalendarWake)
    refreshTicker(collectScheduledHostAlarms(snapshot.state).length + journalSchedule.length + delayed.length > 0)
  }
  const stopTicker = () => {
    tickerEnabled = false
    if (typeof window !== 'undefined') window.removeEventListener('focus', onCalendarWake)
    refreshTicker(false)
    if (midnight !== undefined) { clearTimeout(midnight); midnight = undefined }
  }

  const notifySoundStopped = () => {
    if (snapshot.isRinging || snapshot.isPreviewingSound) {
      updateSnapshot({ isRinging: false, isPreviewingSound: false })
    }
  }

  return {
    getSnapshot: () => snapshot,
    subscribe: fn => {
      listeners.add(fn)
      return () => { listeners.delete(fn) }
    },
    hydrateFromHost,
    acceptImportedNotes: (state, first) => {
      // The host transaction is complete. Imported alarms are inactive;
      // keep local alarms, popups and playback in their current state.
      updateSnapshot({ state, selectedCategoryId: first.categoryId, selectedNoteId: first.id })
    },
    setWorkspaceVisible,
    selectCategory,
    openNote,
    closeNote,
    createCategory,
    renameCategory,
    deleteCategory,
    createNote,
    updateNote,
    reorderNotes,
    deleteNote,
    addTodo,
    addTodosBatch,
    toggleTodo,
    updateTodo,
    deleteTodo,
    autoFormatTodos,
    attachImage,
    attachImagesBatch,
    detachImage,
    setAlarmSound,
    previewAlarmSound,
    stopPreviewAlarmSound,
    checkDueAlarms,
    handleHostAlarmTriggered,
    setJournalSchedule(items, tick) {
      journalSchedule = items
      journalTick = tick
      syncHostAlarmsFn(collectScheduledHostAlarms(snapshot.state))
    },
    receiveJournalAlerts(items) { fireAlerts(items, nowFn()) },
    dismissAlarm,
    cancelJournalAlerts:(id,day)=>discardAlerts(a=>a.noteId==='journal:'+id&&(!day||day===a.journalDay)),
    confirmActiveAlerts,
    inspectActiveAlert,
    startTicker,
    stopTicker,
    notifySoundStopped
  }
}
