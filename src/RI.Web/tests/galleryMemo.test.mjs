import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { transformWithOxc } from 'vite'
import { resolveAssetTimeInfo } from '../src/utils/colorAndMedia.ts'
import { ASSET_NOTES_STORAGE_KEY, readAssetNote, sanitizeAssetNotes, updateAssetNote } from '../src/utils/assetNotes.ts'

test('timestamp priority and local month key match the gallery filter', () => {
  const exif = new Date(2024, 4, 12, 12).getTime()
  const modified = new Date(2025, 0, 8, 12).getTime()
  const indexed = new Date(2026, 10, 9, 12).getTime()
  const ticks = 621355968000000000 + modified * 10000
  const sources = { exifTakenAt: exif / 1000, modifiedAt: ticks, indexedAt: indexed }
  assert.deepEqual(resolveAssetTimeInfo(sources), {
    ms: exif, source: 'exif', shortDate: '2024.05.12', fullDateTime: '2024-05-12 12:00:00',
    ym: '2024-05', ymd: '2024-05-12', labelYm: '2024.05'
  })
  assert.equal(resolveAssetTimeInfo({ ...sources, exifTakenAt: NaN, takenAt: exif }).source, 'exif')
  const fileOnly = resolveAssetTimeInfo({ ...sources, exifTakenAt: Number.MAX_VALUE })
  assert.deepEqual([fileOnly.source, fileOnly.ms, fileOnly.ym], ['modified', modified, '2025-01'])
  const indexedOnly = resolveAssetTimeInfo({ modifiedAt: 0, indexedAt: indexed })
  assert.equal(indexedOnly, null)
  assert.equal(resolveAssetTimeInfo({ modifiedAt: Infinity }), null)
})

// Load the actual React components and settings bridge in Node without starting WebView2.
const compiled = new Map()
for (const name of ['../../assistant/AccountControls','../../assistant/AssistantMarkdown','../../assistant/ImageAssistant','ImageAnnotations', 'InspectorDrawer', 'GalleryMediaCard', 'VinylDisc', 'PhoneWirelessAdbPanel', 'PhoneImportDialog', 'IrSyncPanel', 'AnchoredModal']) {
  const url = new URL('../src/components/canvas/' + name + '.tsx', import.meta.url)
  const { code } = await transformWithOxc(readFileSync(url, 'utf8'), fileURLToPath(url), {
    jsx: { runtime: 'automatic' }
  })
  compiled.set(url.href, code)
}
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('.') && context.parentURL?.startsWith('file:')) {
      for (const extension of ['', '.ts', '.tsx']) {
        const url = new URL(specifier + extension, context.parentURL)
        if (/\.(tsx?|css)$/.test(url.pathname) && existsSync(fileURLToPath(url)))
          return { url: url.href, shortCircuit: true }
      }
    }
    return next(specifier, context)
  },
  load(url, context, next) {
    if (url.startsWith('file:') && url.endsWith('.css'))
      return { format: 'module', source: '', shortCircuit: true }
    if (compiled.has(url)) return { format: 'module', source: compiled.get(url), shortCircuit: true }
    return next(url, context)
  }
})

let receive
let saved = { assetNotes: { 7: '已保存', 8: '保留' } }
globalThis.window = {
  location: { protocol: 'about:' },
  setTimeout, clearTimeout,
  get localStorage() { throw new Error('Web storage is unavailable on NavigateToString') },
  chrome: { webview: {
    addEventListener(_event, listener) { receive = listener },
    postMessage({ id, method, args }) {
      if (method === 'saveUiSettings') saved = structuredClone({ ...saved, ...args })
      assert.ok(method === 'saveUiSettings' || method === 'getUiSettings', method)
      receive({ data: { id, result: method === 'getUiSettings' ? structuredClone(saved) : true } })
    }
  } }
}

const { ComfyParamsPanel, InspectorDrawer } = await import('../src/components/canvas/InspectorDrawer.tsx')
const { ImageNoteBackFace } = await import('../src/components/canvas/GalleryMediaCard.tsx')
const settings = await import('../src/utils/safeStorage.ts')
const { PhoneWirelessAdbPanel } = await import('../src/components/canvas/PhoneWirelessAdbPanel.tsx')
const { PhoneConnectionGuide, PhoneAlbumChecklist, updatePhoneAlbumSelection } = await import('../src/components/canvas/PhoneImportDialog.tsx')
hooks.deregister()

const asset = { id: 7, name: 'sample.png', path: 'sample.png', extension: '.png', kind: 'image', tags: [], note: '旧备注' }
const render = (component, props) => renderToStaticMarkup(createElement(component, props))

test('phone connection guide has a single mode-specific panel and distinct QR instructions', () => {
  for (const [mode, heading] of [['mtp','MTP'],['adb','Android 11+'],['sync','IR Sync']]) {
    const folded = render(PhoneConnectionGuide,{ mode, open:false })
    const guide = render(PhoneConnectionGuide,{ mode, open:true })
    assert.match(folded, /aria-hidden="true"/)
    assert.match(guide, /id="cs-phone-guide-accordion".*aria-hidden="false"/)
    assert.equal(guide.match(/<article/g)?.length, 1)
    assert.equal(guide.match(/<li>/g)?.length, 3)
    assert.ok(guide.includes(heading))
    assert.equal(guide.includes('下载手机端 App'), mode==='sync')
    assert.equal(guide.includes('连接二维码'), mode==='sync')
  }
})

test('wireless panel keeps manual configuration collapsed until requested', () => {
  const props = {
    recent: { endpoint: '10.20.30.40:37371', name: 'Demo Phone' },
    locked: false, selectedDeviceId: '',
    run: async () => {}, onToggle() {}, onConnected() {}, onScan: async () => {}
  }
  const collapsed = render(PhoneWirelessAdbPanel, { ...props, expanded: false })
  assert.match(collapsed, /Demo Phone · 10\.20\.30\.40:37371/)
  assert.match(collapsed, /重连并扫描增量/)
  assert.match(collapsed, /aria-expanded="false"/)
  assert.doesNotMatch(collapsed, /IP:配对端口|IP:连接端口/)
  const expanded = render(PhoneWirelessAdbPanel, { ...props, expanded: true })
  assert.match(expanded, /aria-expanded="true"/)
  assert.match(expanded, /IP:配对端口/)
  assert.match(expanded, /IP:连接端口/)
})

test('checking and unchecking one album preserves another with the same display name', () => {
  const photos = { path: 'DCIM/Camera', name: 'Camera', total: 10, newCount: 4, bytes: 1024 }
  const screenshots = { ...photos, path: 'Pictures/Camera' }
  const synced = { ...photos, path: 'Pictures/Synced', newCount: 0 }
  const props = { albums: [photos, screenshots, synced], disabled: false, onSelectAll() {}, onClear() {}, onCheck() {} }
  let selection = new Set([photos.path])
  selection = updatePhoneAlbumSelection(selection, screenshots, true)
  selection = updatePhoneAlbumSelection(selection, photos, false)
  selection = updatePhoneAlbumSelection(selection, synced, true)
  assert.deepEqual([...selection], [screenshots.path])
  const html = render(PhoneAlbumChecklist, { ...props, selection })
  assert.match(html, /title="DCIM\/Camera"><input type="checkbox"\/>/)
  assert.match(html, /title="Pictures\/Camera"><input type="checkbox" checked=""\/>/)
  assert.match(html, /title="Pictures\/Synced"><input type="checkbox" disabled=""\/>/)
})

test('card and inspector read a shared note after edits in either direction and host reload', async () => {
  let notes = sanitizeAssetNotes((await settings.loadHostUiSettings()).assetNotes)
  const card = () => render(ImageNoteBackFace, { asset, flipped: true, note: readAssetNote(notes, asset) })
  const inspector = () => render(InspectorDrawer, { open: true, detail: asset, note: readAssetNote(notes, asset), onUpdateNote() {} })
  assert.match(card(), />已保存<\/textarea>/)
  assert.match(inspector(), />已保存<\/textarea>/)

  notes = updateAssetNote(notes, asset.id, '从检查器写入')
  assert.match(card(), />从检查器写入<\/textarea>/)
  notes = updateAssetNote(notes, asset.id, '从卡片写入')
  assert.match(inspector(), />从卡片写入<\/textarea>/)
  settings.safeSetJson(ASSET_NOTES_STORAGE_KEY, notes)
  assert.deepEqual(settings.safeGetJson(ASSET_NOTES_STORAGE_KEY, {}), notes)
  settings.saveHostUiSettings({ assetNotes: notes })
  await settings.flushHostUiSettings()
  assert.deepEqual((await settings.loadHostUiSettings()).assetNotes, { 7: '从卡片写入', 8: '保留' })

  settings.saveHostUiSettings({ assetNotes: updateAssetNote(notes, asset.id, '') })
  await settings.flushHostUiSettings()
  notes = sanitizeAssetNotes((await settings.loadHostUiSettings()).assetNotes)
  assert.equal(readAssetNote(notes, asset), '')
  assert.equal(readAssetNote({}, asset), '旧备注')
  assert.equal(notes[8], '保留')
})

test('Comfy panel renders nothing for an ordinary image, including loading and error branches', () => {
  const props = { detail: { ...asset, hasAi: false }, hideWhenEmpty: true, onCopy() {} }
  assert.equal(render(ComfyParamsPanel, props), '')
  assert.equal(render(ComfyParamsPanel, { ...props, analysisLoading: true }), '')
  assert.equal(render(ComfyParamsPanel, { ...props, analysisError: 'network error' }), '')
  assert.match(render(ComfyParamsPanel, { ...props, hideWhenEmpty: false }), /未检测到 ComfyUI/)
  assert.match(render(ComfyParamsPanel, { ...props, detail: { ...asset, hasAi: true, prompt: 'test prompt' } }), /test prompt/)
})

test('offline image inspector retains local workflow and copyable Comfy metadata without submission', () => {
  const detail = { ...asset, hasAi: true, prompt: 'ink drawing', negativePrompt: 'blur',
    workflowJson: '{"nodes":[]}', model: 'base.safetensors', loras: 'ink.safetensors',
    seed: '123456789012345', sampler: 'dpmpp_2m', scheduler: 'karras' }
  const html = render(InspectorDrawer, { open:true, detail, pinned:true, analysisLoading:false,
    onCopy(){}, onSaveWorkflow(){}, onFilterLora(){} })
  for (const token of ['ink drawing','blur','base.safetensors','ink.safetensors','123456789012345','dpmpp_2m','karras','保存工作流','复制工作流','点击复制 Seed']) {
    assert.ok(html.includes(token),token)
  }
  assert.doesNotMatch(html,/发送(到)? ComfyUI|启动 ComfyUI/)
})

test('inspector renders vinyl disc cover and minimalist controls for audio and video assets', () => {
  const audioDetail = {
    id: 21,
    name: 'night-jazz.mp3',
    path: 'night-jazz.mp3',
    extension: '.mp3',
    kind: 'audio',
    previewUrl: 'https://ir-media.local/asset?path=night-jazz.mp3',
    tags: []
  }
  const pausedAudioHtml = render(InspectorDrawer, {
    open: true,
    detail: audioDetail,
    analysisLoading: false,
    pinned: true,
    audio: { track: audioDetail, playing: false, currentTime: 12, duration: 180, volume: 0.8, muted: false, loop: false },
    onTogglePin() {}, onClose() {}, onOpenViewer() {}, onFavorite() {}, onCopy() {}, onEditTags() {}, onSaveWorkflow() {}, onSetBackground() {}, onFilterLora() {}
  })
  assert.match(pausedAudioHtml, /cs-vinyl-disc cs-vinyl-inspector/)
  assert.match(pausedAudioHtml, /data-vinyl-state="paused"/)
  assert.match(pausedAudioHtml, /cs-vinyl-spindle/)
  assert.match(pausedAudioHtml, /cs-insp-minimal-play/)

  const playingAudioHtml = render(InspectorDrawer, {
    open: true,
    detail: audioDetail,
    analysisLoading: false,
    pinned: true,
    audio: { track: audioDetail, playing: true, currentTime: 12, duration: 180, volume: 0.8, muted: false, loop: false },
    onTogglePin() {}, onClose() {}, onOpenViewer() {}, onFavorite() {}, onCopy() {}, onEditTags() {}, onSaveWorkflow() {}, onSetBackground() {}, onFilterLora() {}
  })
  assert.match(playingAudioHtml, /cs-vinyl-disc cs-vinyl-inspector is-playing/)
  assert.match(playingAudioHtml, /data-vinyl-state="playing"/)

  const videoDetail = {
    id: 22,
    name: 'reel.mp4',
    path: 'reel.mp4',
    extension: '.mp4',
    kind: 'video',
    previewUrl: 'https://ir-media.local/asset?path=reel.mp4',
    tags: []
  }
  const videoHtml = render(InspectorDrawer, {
    open: true,
    detail: videoDetail,
    analysisLoading: false,
    pinned: true,
    onTogglePin() {}, onClose() {}, onOpenViewer() {}, onFavorite() {}, onCopy() {}, onEditTags() {}, onSaveWorkflow() {}, onSetBackground() {}, onFilterLora() {}
  })
  assert.match(videoHtml, /cs-inspector-video-stage/)
  assert.match(videoHtml, /cs-insp-minimal-video-bar/)
  assert.match(videoHtml, /cs-insp-minimal-play is-sm/)
})
