import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { transformWithOxc } from 'vite'
import { gridGeometry } from '../src/utils/masonryEngine.ts'

const source = name => readFileSync(new URL(name, import.meta.url), 'utf8')
const compiled = new Map()
for (const name of ['GalleryList', 'PhotoWall3D', 'photoWall/PhotoWallControlIsland', 'photoWall/wallMedia', 'photoWall/WallStill', 'photoWall/PhotoWallCard', 'photoWall/PhotoWallLightbox', 'photoWall/WallMediaDock', 'PortalPopover', 'WallEffectsDrawer', 'AdaptiveCardImage', 'RetryThumbnail']) {
  const url = new URL('../src/components/canvas/' + name + '.tsx', import.meta.url)
  const { code } = await transformWithOxc(readFileSync(url, 'utf8'), fileURLToPath(url), { jsx: { runtime: 'automatic' } })
  compiled.set(url.href, code)
}

const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('.') && context.parentURL?.startsWith('file:')) {
      for (const suffix of ['', '.ts', '.tsx']) {
        const url = new URL(specifier + suffix, context.parentURL)
        if (/\.(tsx?|css)$/.test(url.pathname) && existsSync(fileURLToPath(url))) return { url: url.href, shortCircuit: true }
      }
    }
    return next(specifier, context)
  },
  load(url, context, next) {
    if (url.startsWith('file:') && url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true }
    if (compiled.has(url)) return { format: 'module', source: compiled.get(url), shortCircuit: true }
    return next(url, context)
  }
})
globalThis.window = { location: { protocol: 'about:' } }
const { GalleryListHeader, GalleryListCells, galleryListKind } = await import('../src/components/canvas/GalleryList.tsx')
const { PhotoWall3D } = await import('../src/components/canvas/PhotoWall3D.tsx')
hooks.deregister()
const image = { id: 7, path: 'art.jpg', name: 'art.jpg', kind: 'image', extension: '.jpg', width: 980, height: 1270, sizeBytes: 8192 }
const music = { id: 8, path: 'tune.wav', name: 'tune.wav', kind: 'audio', extension: '.wav', sizeBytes: 1024 }
const render = (component, props) => renderToStaticMarkup(createElement(component, props))

test('third thumbnail stop fills six columns at the reference gallery width, while stored scale wins', () => {
  const host = source('../../RI.DesktopHost/DesktopBridge.cs')
  const app = source('../src/App.tsx')
  const toolbar = source('../src/components/canvas/FloatingToolbar.tsx')
  const [_, min, step] = toolbar.match(/className="cs-zoom-slider"\s*min=\{(\d+)\}\s*max=\{\d+\}\s*step=\{(\d+)\}/)
  const target = Number(min) + 2 * Number(step)
  const grid = gridGeometry(1160, target)
  assert.equal(grid.colCount, 6)
  assert.ok(Math.abs(grid.colWidth - 186) < 3)
  assert.ok(host.includes('_settings.GetInt("UiThumbnailSize", ' + target + ')'))
  assert.ok(host.includes('_settings.SetInt("UiThumbnailSize"'))
  assert.ok(app.includes('snap.uiPreferences.thumbnailSize'))
  assert.ok(app.includes('thumbnailSize: ' + target))
  assert.ok(app.includes('[scale, setScale] = useState(' + target + ')'))
})

test('image list surfaces filename, dimensions, format, size and favorite independently of playback', () => {
  assert.equal(galleryListKind([image]), 'visual')
  assert.equal(galleryListKind([music, image]), 'mixed')
  const row = render(GalleryListCells, { asset: image, index: 158, kind: 'visual' })
  for (const value of ['159', 'art.jpg', '980 × 1270', 'JPG', '8.0 KB', 'cs-list-fav-btn']) assert.ok(row.includes(value), value)
  assert.doesNotMatch(row, /cs-list-play|cs-list-meter/)
})

test('audio rows use metadata, expose transport state and keep missing tags quiet', () => {
  assert.equal(galleryListKind([music]), 'audio')
  const props = { asset: music, kind: 'audio', index: 0 }
  const unknown = render(GalleryListCells, props)
  assert.match(unknown, /tune/)
  assert.doesNotMatch(unknown, /未知歌手|未知专辑|00:00/)
  const playing = render(GalleryListCells, {
    ...props, current: true, playing: true,
    audioMetadata: { 8: { title: 'Rain', artist: 'Blue', album: 'Spring', durationSec: 214 } }
  })
  for (const value of ['Rain', 'Blue', 'Spring', '03:34', 'cs-list-meter', '暂停 Rain']) assert.ok(playing.includes(value), value)
  assert.doesNotMatch(playing, /cs-list-playing-pill/)
})

test('name and size sorting delegate to the toolbar actions, with direction toggled on repeat', () => {
  const changes = []
  const header = GalleryListHeader({
    kind: 'audio', sortMode: 'name', sortDirection: 'asc',
    onSelectSortMode: field => changes.push(field),
    onSelectSortDirection: direction => changes.push(direction)
  })
  const buttons = header.props.children.filter(child => child?.type === 'button')
  buttons[0].props.onClick()
  buttons[1].props.onClick()
  assert.deepEqual(changes, ['desc', 'size', 'asc'])
})

test('photo wall preserves saved media height without a file caption and keeps audio controls accessible', () => {
  const wall = render(PhotoWall3D, {
    assets: [image, music], sections: [], folders: [], activeSection: 'all',
    cardSizes: { 7: { customWidth: 160, customHeight: 211 } }
  })
  const [,width,height]=wall.match(/data-asset-id="7"[^>]*style="[^"]*?width:([\d.]+)px;height:([\d.]+)px/)
  const raster=1.54*1120/(1120-148)
  assert.ok(Number(width)===2*Math.round(160*raster/2))
  assert.ok(Number(height)===2*Math.round(211*raster/2))
  assert.doesNotMatch(wall, /cs-wall-card-foot|art\.jpg|tune\.wav/)
  assert.match(wall, /cs-wall-card-controls/)
  assert.match(wall, /查看特写/)
  assert.ok(source('../src/components/canvas/photoWall/PhotoWallLightbox.tsx').includes('{activeSpot.name}'))
})
