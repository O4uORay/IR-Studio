import assert from 'node:assert/strict'
import { test } from 'node:test'
import { galleryTimeMs, compareGalleryTimes, resolveAssetTimeInfo } from '../src/utils/colorAndMedia.ts'
import { irSyncDownloadUrl, irSyncQrPayload, irSyncQrSvg } from '../src/utils/irSyncQr.ts'
import { createCardTiltController } from '../src/utils/cardTilt3d.ts'
import { computeMasonryLayout } from '../src/utils/masonryEngine.ts'

test('gallery compares original capture, then earlier valid file timestamp, and skips outliers', () => {
  const old = Date.UTC(2024, 2, 7), middle = Date.UTC(2025, 4, 11), newest = Date.UTC(2026, 2, 2)
  const files = [
    { name: 'copied', createdAt: newest, modifiedAt: old },
    { name: 'capture', exifTakenAt: middle, modifiedAt: old },
    { name: 'future-exif', exifTakenAt: Date.UTC(2100, 0, 1), modifiedAt: newest },
    { name: 'unknown', modifiedAt: Date.UTC(1989, 0, 1), indexedAt: newest }
  ]
  assert.deepEqual([...files].sort((a, b) => compareGalleryTimes(galleryTimeMs(a), galleryTimeMs(b)))
    .map(asset => asset.name), ['future-exif','capture','copied','unknown'])
  assert.equal(resolveAssetTimeInfo(files[0])?.ms, old)
  assert.equal(galleryTimeMs({ ...files[0], captureSortAt: null }), null)
  const assets = files.map((file, index) => ({ ...file, id: index + 1, path: file.name, kind: 'video', width: index % 2 ? 1900 : 500, height: 1080 }))
  const sorted = [...assets].sort((a, b) => compareGalleryTimes(galleryTimeMs(a), galleryTimeMs(b)))
  const boxes = computeMasonryLayout({ assets: sorted, stageWidth: 970, scale: 210, cardSizes: {}, mediaDims: {}, preserveInputOrder: true })
  assert.deepEqual(boxes.ordered.map(item => item.id), sorted.map(item => String(item.id)))
})

test('IR Sync QR encodes exactly the endpoint and session token without other metadata', () => {
  const payload = irSyncQrPayload({ ip: '192.168.10.2', port: 32768, token: 'test-token', downloadToken: 'never-in-qr', directory: 'private' })
  assert.deepEqual(JSON.parse(payload), { ip: '192.168.10.2', port: 32768, token: 'test-token' })
  assert.equal(irSyncDownloadUrl({ ip: '192.168.10.2', port: 32768, downloadToken: 'test+token', token: 'never-in-url' }),
    'http://192.168.10.2:32768/download?t=test%2Btoken')
  const svg = irSyncQrSvg(payload)
  assert.ok(svg.size >= 29 && /^M[0-9]+,4h1v1h-1z/.test(svg.path))
})

test('tilt is frame-bounded, writes only active surface variables, and resets on dispose', () => {
  const oldWindow = globalThis.window, oldDocument = globalThis.document
  const callbacks = new Map()
  let id = 0
  const element = () => {
    const values = new Map()
    return { values, isConnected: true, style: { setProperty: (k,v)=>values.set(k,v), removeProperty: k=>values.delete(k) },
      getBoundingClientRect: ()=>({ left:0, top:0, width:100, height:100 }) }
  }
  globalThis.window = { requestAnimationFrame: cb=>{callbacks.set(++id,cb); return id}, cancelAnimationFrame: n=>callbacks.delete(n) }
  globalThis.document = { documentElement: { dataset: {} } }
  const tilt = createCardTiltController()
  const host = element(), surface = element()
  const image = { source: 'same' }
  surface.image = image
  try {
    tilt.move(host, surface, 90, 10)
    tilt.move(host, surface, 95, 5)
    assert.equal(callbacks.size, 1)
    let frames = 0
    while (callbacks.size && frames++ < 200) {
      const [key, callback] = callbacks.entries().next().value
      callbacks.delete(key); callback()
    }
    assert.ok(/perspective\(860px\) rotateX\([1-9]/.test(surface.values.get('--card-tilt')) && host.values.has('--sheen-x'))
    assert.equal(surface.image, image)
    assert.equal(callbacks.size, 0)
    tilt.reset(true)
    assert.equal(surface.values.size, 0)
  } finally {
    tilt.dispose()
    globalThis.window = oldWindow
    globalThis.document = oldDocument
  }
})
