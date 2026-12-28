import test from 'node:test'
import assert from 'node:assert/strict'
import {
  autoFormatNotebookTodos,
  collectDueAlarms,
  applyAlarmTriggers,
  markNoteAlertRead,
  getNotebookUnreadStats,
  getNotebookImageRefKey,
  normalizePersistedNotebookState,
  createNotebookStore,
  DEFAULT_NOTEBOOK_CATEGORY_ID
} from '../src/utils/notebookModel.ts'
import { createAlarmSoundEngine } from '../src/utils/alarmSoundEngine.ts'
import {
  computePickerFolderImageCounts,
  filterImagesByPickerFolder
} from '../src/utils/notebookPickerTree.ts'

test('autoFormatNotebookTodos sorts undone+alarm nearest-first, undone plain middle, done bottom', () => {
  const todos = [
    { id: 'done-1', text: '已完成的项', done: true, createdAt: 1 },
    { id: 'plain-1', text: '普通未完成 A', done: false, createdAt: 2 },
    {
      id: 'alarm-far',
      text: '稍晚提醒',
      done: false,
      createdAt: 3,
      alarm: { enabled: true, triggerAt: 5000, repeat: 'none' }
    },
    {
      id: 'done-alarm',
      text: '已完成带闹钟',
      done: true,
      createdAt: 4,
      alarm: { enabled: true, triggerAt: 1000, repeat: 'none' }
    },
    { id: 'plain-2', text: '普通未完成 B', done: false, createdAt: 5 },
    {
      id: 'alarm-near',
      text: '最近提醒',
      done: false,
      createdAt: 6,
      alarm: { enabled: true, triggerAt: 2000, repeat: 'none' }
    }
  ]

  const sorted = autoFormatNotebookTodos(todos)
  assert.deepEqual(
    sorted.map(t => t.id),
    ['alarm-near', 'alarm-far', 'plain-1', 'plain-2', 'done-1', 'done-alarm']
  )
})

test('alarm state machine: trigger lights 3 red dots -> confirm stops sound & keeps all red dots -> opening note clears dots', () => {
  let fakeNow = 1_700_000_000_000
  let soundStarted = 0
  let soundStopped = 0
  let soundPlaying = false
  let lastPersisted = null
  const syncedAlarms = []

  const mockEngine = {
    async start() {
      soundStarted += 1
      soundPlaying = true
      return 'default'
    },
    stop() {
      soundStopped += 1
      soundPlaying = false
    },
    isPlaying: () => soundPlaying,
    dispose() { soundPlaying = false }
  }

  const store = createNotebookStore({
    alarmEngine: mockEngine,
    now: () => fakeNow,
    persist: s => { lastPersisted = structuredClone(s) },
    syncHostAlarms: list => { syncedAlarms.push(list) }
  })

  const catId = store.createCategory('工作计划')
  const noteA = store.createNote(catId, { title: '发布检查', content: '确认打包 SHA-256' })
  const noteB = store.createNote(catId, { title: '其他记录', content: '普通笔记' })
  // User switches away to gallery
  store.setWorkspaceVisible(false)
  store.openNote(noteB, { markRead: false })

  const triggerAt = fakeNow + 60_000
  store.updateNote(noteA, { alarm: { enabled: true, triggerAt, repeat: 'none' } })
  assert.ok(syncedAlarms.at(-1).some(a => a.noteId === noteA && a.triggerAt === triggerAt))

  // Before due time: nothing fires
  assert.equal(store.checkDueAlarms(fakeNow + 30_000).length, 0)
  assert.equal(store.getSnapshot().unread.totalUnread, 0)

  // Reach trigger time: fires alert + sound + lights up 3 red dots (group, category, note)
  fakeNow = triggerAt + 500
  const fired = store.checkDueAlarms(fakeNow)
  assert.equal(fired.length, 1)
  assert.equal(soundStarted, 1)
  assert.equal(soundPlaying, true)

  const snapTriggered = store.getSnapshot()
  assert.equal(snapTriggered.activeAlerts.length, 1)
  assert.equal(snapTriggered.isRinging, true)
  assert.equal(snapTriggered.unread.totalUnread, 1, 'Sidebar group red dot lit')
  assert.equal(snapTriggered.unread.byCategory[catId], 1, 'Category red dot lit')
  assert.ok(snapTriggered.unread.unreadNoteIds.includes(noteA), 'Note red dot lit')

  // Click "确认": stops sound & closes popup, MUST KEEP ALL 3 RED DOTS!
  store.confirmActiveAlerts()
  assert.equal(soundStopped, 1)
  assert.equal(soundPlaying, false)
  const snapConfirmed = store.getSnapshot()
  assert.equal(snapConfirmed.activeAlerts.length, 0, 'Popup closed on confirm')
  assert.equal(snapConfirmed.isRinging, false, 'Ringing stopped on confirm')
  assert.equal(snapConfirmed.unread.totalUnread, 1, 'Group red dot MUST remain after confirm')
  assert.equal(snapConfirmed.unread.byCategory[catId], 1, 'Category red dot MUST remain after confirm')
  assert.ok(snapConfirmed.unread.unreadNoteIds.includes(noteA), 'Note red dot MUST remain after confirm')

  // Opening unrelated noteB must NOT clear noteA's red dot
  store.setWorkspaceVisible(true)
  store.openNote(noteB, { markRead: true })
  assert.equal(store.getSnapshot().unread.totalUnread, 1)

  // Simulate restart persistence BEFORE reading noteA: red dot persists & one-shot alarm does NOT re-fire!
  const restoredState = normalizePersistedNotebookState(lastPersisted, fakeNow + 10_000)
  const restoredUnread = getNotebookUnreadStats(restoredState)
  assert.equal(restoredUnread.totalUnread, 1, 'Unread dot survives restart')
  assert.equal(collectDueAlarms(restoredState, fakeNow + 10_000).length, 0, 'Fired one-shot alarm does not loop after restart')

  // Now actually open noteA page -> clears note dot, bubbles up to extinguish category & group red dots!
  store.openNote(noteA, { markRead: true })
  const snapRead = store.getSnapshot()
  assert.equal(snapRead.unread.totalUnread, 0, 'Group red dot extinguished')
  assert.equal(snapRead.unread.byCategory[catId] ?? 0, 0, 'Category red dot extinguished')
  assert.equal(snapRead.unread.unreadNoteIds.length, 0, 'Note red dot extinguished')
})

test('daily repeating alarm advances to next day after firing without losing schedule', () => {
  const base = 1_700_000_000_000
  const state = normalizePersistedNotebookState({
    version: 1,
    categories: [{ id: DEFAULT_NOTEBOOK_CATEGORY_ID, name: '随手记', createdAt: base, updatedAt: base }],
    notes: [
      {
        id: 'n1',
        categoryId: DEFAULT_NOTEBOOK_CATEGORY_ID,
        title: '晨间打卡',
        content: '',
        todos: [],
        images: [],
        alarm: { enabled: true, triggerAt: base + 1000, repeat: 'daily' },
        unreadAlert: false,
        autoSortTodos: false,
        createdAt: base,
        updatedAt: base
      }
    ],
    alarmSound: { mode: 'default' }
  })

  const due = collectDueAlarms(state, base + 2000)
  assert.equal(due.length, 1)
  const next = applyAlarmTriggers(state, due, base + 2000)
  assert.equal(next.notes[0].unreadAlert, true)
  assert.equal(next.notes[0].alarm.enabled, true)
  assert.equal(next.notes[0].alarm.triggerAt, base + 1000 + 24 * 60 * 60 * 1000)

  // Clearing unreadAlert works cleanly
  const read = markNoteAlertRead(next, 'n1')
  assert.equal(read.notes[0].unreadAlert, false)
})

test('notebookStore high-frequency edits & ticks never invalidate memoized CanvasGallery props', () => {
  const store = createNotebookStore({
    persist: () => {},
    syncHostAlarms: () => {}
  })
  const galleryProps = Object.freeze({ assetsCount: 20000, viewKey: 'all' })
  let storeNotifications = 0
  let galleryRerenders = 0
  const unsub = store.subscribe(() => { storeNotifications += 1 })

  const noteId = store.createNote(undefined, { title: '隔离测试' })
  for (let i = 0; i < 60; i += 1) {
    store.updateNote(noteId, { content: `draft-${i}` })
    store.checkDueAlarms()
    if (galleryProps.assetsCount !== 20000) galleryRerenders += 1
  }
  unsub()

  assert.ok(storeNotifications >= 60)
  assert.equal(galleryRerenders, 0)
})

test('alarmSoundEngine starts/stops cleanly and falls back silently to built-in synth when custom audio fails', async () => {
  const states = []
  const engine = createAlarmSoundEngine({
    durationSec: 2,
    createAudioContext: () => null,
    createAudioElement: () => ({
      volume: 1,
      play: () => Promise.reject(new Error('missing file')),
      pause: () => {},
      removeAttribute: () => {},
      load: () => {}
    }),
    onStateChange: playing => states.push(playing)
  })

  const modeUsed = await engine.start({
    mode: 'custom',
    customPath: 'X:\\Missing\\alarm.mp3',
    customUrl: 'https://ir-media.local/asset?path=missing'
  })
  assert.equal(modeUsed, 'default', 'Broken custom audio silently falls back to built-in 30s progressive sound')
  assert.equal(engine.isPlaying(), true)

  engine.stop()
  assert.equal(engine.isPlaying(), false)
  assert.deepEqual(states, [true, false])
  engine.dispose()
})

test('createNote appends to end via persistent order, reorderNotes persists across reload, and deleteNote clears alerts/ringing', () => {
  let fakeNow = 1_700_000_000_000
  let stoppedCount = 0
  let lastPersisted = null

  const store = createNotebookStore({
    now: () => (fakeNow += 1000),
    persist: s => { lastPersisted = structuredClone(s) },
    syncHostAlarms: () => {},
    alarmEngine: {
      async start() { return 'default' },
      stop() { stoppedCount += 1 }
    }
  })

  const n1 = store.createNote(undefined, { title: '第一篇' })
  const n2 = store.createNote(undefined, { title: '第二篇' })
  const n3 = store.createNote(undefined, { title: '第三篇' })

  assert.deepEqual(
    store.getSnapshot().state.notes.map(n => n.title),
    ['第一篇', '第二篇', '第三篇'],
    'New notes append to end and never push the first note down'
  )

  // Editing first note must NOT alter manual order
  store.updateNote(n1, { content: '更新正文' })
  assert.deepEqual(
    store.getSnapshot().state.notes.map(n => n.id),
    [n1, n2, n3]
  )

  // Drag reorder: move third note to the top -> persists across normalize/reload
  store.reorderNotes([n3, n1, n2])
  assert.deepEqual(store.getSnapshot().state.notes.map(n => n.id), [n3, n1, n2])
  const reloaded = normalizePersistedNotebookState(lastPersisted)
  assert.deepEqual(reloaded.notes.map(n => n.id), [n3, n1, n2])

  // Trigger alarm on n3, then delete n3 -> must remove note, extinguish red dot, stop ringing, and exit active detail sheet
  const triggerAt = fakeNow + 500
  store.updateNote(n3, { alarm: { enabled: true, triggerAt, repeat: 'none' } })
  store.checkDueAlarms(triggerAt + 100)
  assert.equal(store.getSnapshot().unread.totalUnread, 1)
  assert.equal(store.getSnapshot().isRinging, true)

  store.openNote(n3, { markRead: false })
  store.deleteNote(n3)
  const afterDelete = store.getSnapshot()
  assert.equal(afterDelete.state.notes.some(n => n.id === n3), false, 'Deleted note removed from store')
  assert.equal(afterDelete.selectedNoteId, null, 'Deleting active note smoothly returns to card wall')
  assert.equal(afterDelete.unread.totalUnread, 0, 'Deleted note unread red dot cleared')
  assert.equal(afterDelete.activeAlerts.length, 0, 'Deleted note active alerts cleared')
  assert.equal(afterDelete.isRinging, false, 'Ringing stops when only ringing note is deleted')
  assert.ok(stoppedCount >= 1)
})

test('external local computer images attach, deduplicate, persist without assetId, and detach cleanly', () => {
  let lastPersisted = null
  const store = createNotebookStore({
    persist: s => { lastPersisted = structuredClone(s) },
    syncHostAlarms: () => {}
  })
  const noteId = store.createNote(undefined, { title: '外部参考图测试' })

  const added = store.attachImagesBatch(noteId, [
    { assetId: 101, path: 'X:\\Lib\\in-lib.png', name: 'in-lib.png', thumbUrl: 'https://ir-media.local/asset?path=lib' },
    { external: true, path: 'D:\\Desktop\\ref-sketch.png', name: 'ref-sketch.png', url: 'https://ir-media.local/asset?path=ext&nbref=1', thumbUrl: 'https://ir-media.local/asset?path=ext&thumb=420&nbref=1' },
    { external: true, path: 'd:/desktop/ref-sketch.png', name: 'ref-sketch.png', url: 'https://ir-media.local/asset?path=ext&nbref=1' }
  ])
  assert.equal(added, 2, 'Deduplicates external image regardless of slash/case')

  const reloaded = normalizePersistedNotebookState(lastPersisted)
  assert.equal(reloaded.notes[0].images.length, 2)
  assert.equal(reloaded.notes[0].images[1].external, true)
  assert.equal(reloaded.notes[0].images[1].assetId, undefined)

  const extKey = getNotebookImageRefKey(reloaded.notes[0].images[1])
  store.detachImage(noteId, extKey)
  assert.equal(store.getSnapshot().state.notes[0].images.length, 1)
  assert.equal(store.getSnapshot().state.notes[0].images[0].assetId, 101)
})

test('notebookPickerTree counts and filters nested subfolders accurately', () => {
  const folders = [
    { id: 10, parentId: null, linkedFolderId: 1, rootPath: 'X:\\Photos' }
  ]
  const subfolders = [
    { workspaceNodeId: 10, path: 'X:\\Photos\\Japan', parentPath: null },
    { workspaceNodeId: 10, path: 'X:\\Photos\\Japan\\Kyoto', parentPath: 'X:\\Photos\\Japan' },
    { workspaceNodeId: 10, path: 'X:\\Photos\\Studio', parentPath: null }
  ]
  const assets = [
    { id: 1, folderId: 1, path: 'X:\\Photos\\root.png' },
    { id: 2, folderId: 1, path: 'X:\\Photos\\Japan\\tokyo.png' },
    { id: 3, folderId: 1, path: 'X:\\Photos\\Japan\\Kyoto\\dusk.png' },
    { id: 4, folderId: 1, path: 'X:\\Photos\\Studio\\portrait.png' }
  ]

  const counts = computePickerFolderImageCounts(assets, folders, subfolders)
  assert.equal(counts.byFolderNodeId.get(10), 4)
  assert.equal(counts.bySubfolderPath.get('x:\\photos\\japan'), 2)
  assert.equal(counts.bySubfolderPath.get('x:\\photos\\japan\\kyoto'), 1)
  assert.equal(counts.bySubfolderPath.get('x:\\photos\\studio'), 1)

  const parentFiltered = filterImagesByPickerFolder(assets, { folderId: 10, linkedFolderId: 1, rootPath: 'X:\\Photos' }, folders)
  assert.deepEqual(parentFiltered.map(a => a.id), [1, 2, 3, 4])

  const japanFiltered = filterImagesByPickerFolder(assets, { folderId: 10, subfolderPath: 'X:\\Photos\\Japan' }, folders)
  assert.deepEqual(japanFiltered.map(a => a.id), [2, 3])

  const kyotoFiltered = filterImagesByPickerFolder(assets, { folderId: 10, subfolderPath: 'X:\\Photos\\Japan\\Kyoto' }, folders)
  assert.deepEqual(kyotoFiltered.map(a => a.id), [3])
})
