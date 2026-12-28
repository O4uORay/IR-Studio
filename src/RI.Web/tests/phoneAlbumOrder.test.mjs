import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { CARD_TILT_MAX_DEG, CARD_TILT_MAX_ROLL_DEG, CARD_TILT_PERSPECTIVE, computeCardTilt, formatCardTiltTransform } from '../src/utils/cardTilt3d.ts'
import { movePhoneAlbum, orderPhoneAlbums, readPhoneAlbumOrder } from '../src/utils/phoneAlbumOrder.ts'

test('dropping before or after another album produces the persisted order after a reload', () => {
  const albums = ['camera', 'messages', 'screenshots', 'download'].map(id => ({ id }))
  const initial = albums.map(album => album.id)
  const movedLeft = movePhoneAlbum(initial, 'screenshots', 'camera', 'before')
  assert.deepEqual(movedLeft, ['screenshots', 'camera', 'messages', 'download'])
  const movedRight = movePhoneAlbum(movedLeft, 'camera', 'download', 'after')
  const persisted = readPhoneAlbumOrder(JSON.parse(JSON.stringify({ ids: movedRight })))
  assert.deepEqual(orderPhoneAlbums(albums, persisted).map(album => album.id),
    ['screenshots', 'messages', 'download', 'camera'])
  assert.deepEqual(movePhoneAlbum(persisted, 'download', 'download', 'after'), persisted)
  assert.deepEqual(initial, ['camera', 'messages', 'screenshots', 'download'])
})

test('new albums follow saved entries and stale or malformed entries do not hide albums', () => {
  const albums = ['camera', 'screenshots', 'new'].map(id => ({ id }))
  const saved = readPhoneAlbumOrder({ ids: ['deleted', 'screenshots', null, 'screenshots', 'camera'] })
  assert.deepEqual(orderPhoneAlbums(albums, saved).map(album => album.id), ['screenshots', 'camera', 'new'])
  assert.deepEqual(readPhoneAlbumOrder({ ids: 'damaged' }), [])
})

test('Phone album cards reuse exact main-gallery 3D tilt math, sheen layer and drag-pause protection', () => {
  const rect = { left: 100, top: 200, width: 240, height: 240 }
  const center = computeCardTilt(220, 320, rect)
  assert.deepEqual(center, { sheenX: 50, sheenY: 50, targetRx: -0, targetRy: 0, targetRz: 0 })

  const topLeft = computeCardTilt(100, 200, rect)
  assert.equal(topLeft.sheenX, 0)
  assert.equal(topLeft.sheenY, 0)
  assert.equal(topLeft.targetRx, CARD_TILT_MAX_DEG)
  assert.equal(topLeft.targetRy, -CARD_TILT_MAX_DEG)
  assert.equal(topLeft.targetRz, CARD_TILT_MAX_ROLL_DEG)

  const bottomRight = computeCardTilt(340, 440, rect)
  assert.equal(bottomRight.targetRx, -CARD_TILT_MAX_DEG)
  assert.equal(bottomRight.targetRy, CARD_TILT_MAX_DEG)
  assert.equal(bottomRight.targetRz, CARD_TILT_MAX_ROLL_DEG)

  assert.equal(
    formatCardTiltTransform(6.5, -8.25, 1.25),
    `perspective(${CARD_TILT_PERSPECTIVE}px) rotateX(6.50deg) rotateY(-8.25deg) rotateZ(1.25deg) scale(1)`
  )

  const source = readFileSync(new URL('../src/components/canvas/PhoneAlbums.tsx', import.meta.url), 'utf8')
  const css = readFileSync(new URL('../src/components/canvas/phone-import.css', import.meta.url), 'utf8')
  const sidebarSource = readFileSync(new URL('../src/components/canvas/SidebarDrawer.tsx', import.meta.url), 'utf8')
  assert.match(source, /createCardTiltController/)
  assert.match(source, /cs-phone-stack-edge/)
  assert.match(source, /cs-phone-card-surface/)
  assert.match(source, /cs-phone-card-scrim/)
  assert.match(source, /cs-phone-card-overlay/)
  assert.match(source, /cs-card-sheen/)
  assert.match(source, /tiltRef\.current\?\.reset\(true\)/)
  // Long album paths stay out of the native hover tooltip.
  assert.doesNotMatch(source, /cs-phone-card-remote/)
  assert.doesNotMatch(source.split("export function PhoneAlbumMenu")[0], /title=/)
  assert.doesNotMatch(source, /setDragImage/)
  assert.match(source, /cs-phone-floating-ghost/)
  assert.match(source, /data-view=\{listView/)
  assert.match(css, /\.cs-phone-wall\[data-reordering\] \.cs-phone-card \.cs-phone-card-surface/)
  // Sidebar retains clean Phone entry + import button without redundant Phone album sub-list
  assert.match(sidebarSource, /导入手机相册/)
  assert.doesNotMatch(sidebarSource, /aria-label="Phone 相册"/)
})
