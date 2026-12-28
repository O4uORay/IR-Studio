import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  DRAG_CORE_INSET_RATIO,
  MIN_VIDEO_MEDIA_HEIGHT,
  MIN_VIDEO_ROW_SPAN,
  MASONRY_CAPTION_HEIGHT,
  arrangeByResolution,
  computeMasonryLayout,
  computeResolutionScore,
  gridGeometry,
  inferBentoSize,
  pickMasonryCoreHitTarget,
  startMasonryDrag
} from '../src/utils/masonryEngine.ts'
import {
  createCategoryAlbum,
  deleteCategoryAlbum,
  addAssetsToCategoryAlbum,
  pruneCategoryAlbumAssets,
  removeAssetsFromCategoryAlbum,
  renameCategoryAlbum,
  readCollapsedCategoryIds,
  sanitizeCategoryAlbums,
  serializeCategoryAlbums
} from '../src/utils/categoryAlbums.ts'
import {
  clampAnchoredPopoverPosition,
  clampPointMenuPosition
} from '../src/utils/menuClamp.ts'
import {
  resolveRestoredViewContext,
  sanitizeSavedViewContext
} from '../src/utils/startupState.ts'
import {
  galleryHdPreviewUrl,
  isHdPreviewUrl,
  isViewportThumbnail,
  viewportThumbnailIdentity,
  viewportThumbnailUrl
} from '../src/utils/viewportThumbnails.ts'
import { resolveGalleryCardHdEdge } from '../src/utils/cardImageQuality.ts'
import {
  PHONE_DRAG_SWAP_COOLDOWN_MS,
  movePhoneAlbum,
  pickPhoneAlbumDropTarget
} from '../src/utils/phoneAlbumOrder.ts'
import {
  assetToImmediateDetail,
  clearRenderedCardThumb,
  rememberRenderedCardThumb,
  resolveInspectorHdPreview,
  resolveInspectorInstantThumb
} from '../src/utils/inspectorInstant.ts'

test('extreme ultrawide and metadata-missing videos never flatten into thin strips in masonryEngine', () => {
  const videos = [
    { id: 1, path: 'X:/v1.mp4', name: 'ultra32x9.mp4', extension: '.mp4', kind: 'video', width: 3840, height: 1080, sizeBytes: 1000, folderId: 1, favorite: false, hidden: false, modifiedAt: 0, hasAi: false },
    { id: 2, path: 'X:/v2.mp4', name: 'cinema21x9.mp4', extension: '.mp4', kind: 'video', width: 2560, height: 1080, sizeBytes: 1000, folderId: 1, favorite: false, hidden: false, modifiedAt: 0, hasAi: false },
    { id: 3, path: 'X:/v3.mp4', name: 'banner5x1.mp4', extension: '.mp4', kind: 'video', width: 2500, height: 500, sizeBytes: 1000, folderId: 1, favorite: false, hidden: false, modifiedAt: 0, hasAi: false },
    { id: 4, path: 'X:/v4.mp4', name: 'nodims.mp4', extension: '.mp4', kind: 'video', sizeBytes: 1000, folderId: 1, favorite: false, hidden: false, modifiedAt: 0, hasAi: false }
  ]

  for (const scale of [150, 190, 220, 270]) {
    for (const showCaptions of [false, true]) {
      const result = computeMasonryLayout({
        assets: videos,
        stageWidth: 960,
        scale,
        showCaptions,
        cardSizes: {},
        mediaDims: {},
        preserveInputOrder: true
      })
      const minExpectedHeight = MIN_VIDEO_MEDIA_HEIGHT + (showCaptions ? MASONRY_CAPTION_HEIGHT : 0)
      for (const { asset, box } of result.ordered) {
        assert.ok(box.rowSpan >= MIN_VIDEO_ROW_SPAN, `video ${asset.name} scale=${scale} rowSpan=${box.rowSpan}`)
        assert.ok(box.h >= minExpectedHeight, `video ${asset.name} scale=${scale} captions=${showCaptions} h=${box.h} < ${minExpectedHeight}`)
      }
      // Verify no overlaps
      for (let i = 0; i < result.ordered.length; i++) {
        for (let j = i + 1; j < result.ordered.length; j++) {
          const a = result.ordered[i].box
          const b = result.ordered[j].box
          assert.ok(
            a.col + a.colSpan <= b.col || b.col + b.colSpan <= a.col ||
            a.row + a.rowSpan <= b.row || b.row + b.rowSpan <= a.row,
            'video cards must not overlap'
          )
        }
      }
      const inferred = inferBentoSize(videos[2], scale, undefined, undefined, 1, result.gap, result, showCaptions ? MASONRY_CAPTION_HEIGHT : 0)
      assert.ok(inferred.rowSpan >= MIN_VIDEO_ROW_SPAN)
    }
  }
})

test('category albums support create, rename, add, remove, delete, prune and persistence round-trip', () => {
  const first = createCategoryAlbum([], '角色参考', 1000)
  assert.ok(first)
  assert.equal(first.albums.length, 1)
  assert.equal(first.created.name, '角色参考')

  const second = createCategoryAlbum(first.albums, '光影氛围', 2000, [10, 20, 10])
  assert.ok(second)
  assert.deepEqual(second.created.assetIds, [10, 20])

  // Add single & batch assets to album 1
  const moved = addAssetsToCategoryAlbum(second.albums, first.created.id, [10, 30, 40])
  assert.equal(moved.addedCount, 3)
  assert.deepEqual(moved.albums[0].assetIds, [10, 30, 40])

  // Adding from another album preserves its membership
  const transferred = addAssetsToCategoryAlbum(moved.albums, first.created.id, [20])
  assert.equal(transferred.addedCount, 1)
  assert.deepEqual(transferred.albums[0].assetIds, [10, 30, 40, 20])
  assert.deepEqual(transferred.albums[1].assetIds, [10, 20])

  // Rename & round-trip serialization
  const renamed = renameCategoryAlbum(transferred.albums, first.created.id, '精选角色')
  assert.equal(renamed[0].name, '精选角色')
  const roundTripped = sanitizeCategoryAlbums(JSON.parse(JSON.stringify(serializeCategoryAlbums(renamed))))
  assert.deepEqual(roundTripped, renamed)

  // Remove asset & prune deleted files
  const removed = removeAssetsFromCategoryAlbum(roundTripped, first.created.id, [30])
  assert.equal(removed.removedCount, 1)
  assert.deepEqual(removed.albums[0].assetIds, [10, 40, 20])

  const pruned = pruneCategoryAlbumAssets(removed.albums, new Set([10]))
  assert.deepEqual(pruned[0].assetIds, [40, 20])
  assert.deepEqual(pruned[1].assetIds, [20])

  // SavedViewContext restores existing category album & falls back if deleted
  const validSections = new Set(['all', 'image'])
  const validMedia = new Set(['image', 'video', 'audio'])
  const saved = sanitizeSavedViewContext({ section: 'all', categoryAlbumId: first.created.id, scrollTop: 120 }, validSections, validMedia)
  assert.equal(saved.categoryAlbumId, first.created.id)

  const okRestore = resolveRestoredViewContext(saved, {
    folders: [], subfolders: [], customFilters: [], categoryAlbums: pruned, validSections
  })
  assert.equal(okRestore.fellBack, false)
  assert.equal(okRestore.categoryAlbumId, first.created.id)

  const afterDelete = deleteCategoryAlbum(pruned, first.created.id)
  assert.equal(afterDelete.length, 1)
  const fallbackRestore = resolveRestoredViewContext(saved, {
    folders: [], subfolders: [], customFilters: [], categoryAlbums: afterDelete, validSections
  })
  assert.equal(fallbackRestore.fellBack, true)
  assert.equal(fallbackRestore.categoryAlbumId, undefined)
})

test('typed media categories round trip, reject invalid parents and delete the whole selected branch', () => {
  const legacy = createCategoryAlbum([], '普通分类', 1, [1])
  const image = createCategoryAlbum(legacy.albums, '图片分类', 2, [2], { mediaType: 'image' })
  const child = createCategoryAlbum(image.albums, '子分类', 3, [2], { mediaType: 'image', parentId: image.created.id })
  const leaf = createCategoryAlbum(child.albums, '末级', 4, [], { mediaType: 'image', parentId: child.created.id })
  assert.equal(leaf.created.parentId, child.created.id)
  assert.equal(child.created.mediaType, 'image')
  assert.deepEqual(sanitizeCategoryAlbums(serializeCategoryAlbums(leaf.albums)), leaf.albums)
  assert.equal(createCategoryAlbum(leaf.albums, '跨媒体', 5, [], { mediaType: 'video', parentId: child.created.id }), null)
  assert.equal(createCategoryAlbum(leaf.albums, '未知父级', 5, [], { mediaType: 'audio', parentId: 'missing' }), null)
  assert.deepEqual(deleteCategoryAlbum(leaf.albums, child.created.id), image.albums)
  const duplicate = addAssetsToCategoryAlbum(leaf.albums, child.created.id, [2, 2, -1, NaN, 0], 99)
  assert.equal(duplicate.addedCount, 0)
  assert.deepEqual(duplicate.albums, leaf.albums)
  const missing = addAssetsToCategoryAlbum(leaf.albums, 'missing', [2], 99)
  assert.equal(missing.addedCount, 0)
  assert.deepEqual(missing.albums, leaf.albums)
  const damaged = sanitizeCategoryAlbums({ albums: [
    { ...image.created, parentId: child.created.id }, child.created,
    { ...leaf.created, parentId: 'absent' }, legacy.created
  ] })
  assert.equal(damaged.length, 4)
  assert.equal(damaged[2].parentId, undefined)
  assert.ok(!damaged[0].parentId || !damaged[1].parentId)
  assert.deepEqual(damaged[3], legacy.created)
})

test('collapsed category IDs tolerate missing settings, duplicates and malformed keys', () => {
  assert.deepEqual([...readCollapsedCategoryIds(null)], [])
  assert.deepEqual([...readCollapsedCategoryIds({ collapsed: [' image ', 'ca-1', 'ca-1', 2, '', null] })], ['image', 'ca-1'])
})

test('portal menu clamping keeps popovers and context menus 100% inside all four viewport edges', () => {
  const vp = { width: 1000, height: 700 }
  const cases = [
    { x: 0, y: 0 },
    { x: -20, y: 120 },
    { x: 998, y: 120 },
    { x: 240, y: 696 },
    { x: 996, y: 696 }
  ]
  for (const pt of cases) {
    const pos = clampPointMenuPosition(pt.x, pt.y, 220, 320, vp)
    assert.ok(pos.left >= 8, `left=${pos.left} for ${JSON.stringify(pt)}`)
    assert.ok(pos.top >= 8, `top=${pos.top} for ${JSON.stringify(pt)}`)
    assert.ok(pos.left + 220 <= vp.width - 8, `right=${pos.left + 220}`)
    assert.ok(pos.top + 320 <= vp.height - 8, `bottom=${pos.top + 320}`)
  }

  // Left-edge sidebar group button anchored popover must never clip past x=0
  const sidebarGear = clampAnchoredPopoverPosition(
    { left: 140, top: 260, right: 162, bottom: 282, width: 22, height: 22 },
    196, 220, vp, { align: 'end', placement: 'bottom' }
  )
  assert.ok(sidebarGear.left >= 8)
  assert.ok(sidebarGear.left + 196 <= vp.width - 8)
  assert.ok(sidebarGear.top >= 8)
  assert.ok(sidebarGear.top + 220 <= vp.height - 8)

  // Right-edge submenu flips cleanly to left side without clipping
  const submenu = clampAnchoredPopoverPosition(
    { left: 820, top: 520, right: 988, bottom: 552, width: 168, height: 32 },
    200, 260, vp, { placement: 'right' }
  )
  assert.equal(submenu.flipX, true)
  assert.ok(submenu.left >= 8 && submenu.left + 200 <= vp.width - 8)
  assert.ok(submenu.top >= 8 && submenu.top + 260 <= vp.height - 8)
})

test('thumbnail identity ignores thumb=640/800 and PhoneAlbums uses Pointer Events without HTML5 draggable', () => {
  const url640 = 'https://ir-media.local/asset?path=abc&thumb=640&tv=2&len=5000'
  const url800 = 'https://ir-media.local/asset?path=abc&thumb=800&tv=2&len=5000'
  assert.equal(viewportThumbnailIdentity(url640), viewportThumbnailIdentity(url800))

  const adaptive = readFileSync(new URL('../src/components/canvas/AdaptiveCardImage.tsx', import.meta.url), 'utf8')
  assert.match(adaptive, /identityKey=/)
  assert.doesNotMatch(adaptive, /key=\{src\}/)

  const phoneAlbums = readFileSync(new URL('../src/components/canvas/PhoneAlbums.tsx', import.meta.url), 'utf8')
  assert.doesNotMatch(phoneAlbums, /draggable=\{(?!false\b)|setDragImage/)
  assert.match(phoneAlbums, /onPointerDown/)
  assert.match(phoneAlbums, /cs-phone-floating-ghost/)
  assert.match(phoneAlbums, /getAnimations\(\)/)
})

test('Phone album drag target uses core-zone hysteresis (15%~85%) and swap cooldown to prevent edge oscillation', () => {
  const order = ['a', 'b', 'c']
  const rects = new Map([
    ['a', { id: 'a', left: 0, top: 0, width: 200, height: 150 }],
    ['b', { id: 'b', left: 220, top: 0, width: 200, height: 150 }],
    ['c', { id: 'c', left: 440, top: 0, width: 200, height: 150 }]
  ])

  // Hovering inside the outer 15% edge buffer (220..250) must NOT trigger a swap
  assert.equal(pickPhoneAlbumDropTarget(225, 75, order, rects, 'a', { now: 1000 }), null)
  assert.equal(pickPhoneAlbumDropTarget(245, 75, order, rects, 'a', { now: 1000 }), null)
  // Hovering in the gap between cards must NOT trigger a swap
  assert.equal(pickPhoneAlbumDropTarget(210, 75, order, rects, 'a', { now: 1000 }), null)

  // Entering the core zone (15%~85% => x in [250, 390]) cleanly commits move after target 'b'
  const hit = pickPhoneAlbumDropTarget(270, 75, order, rects, 'a', { now: 1000 })
  assert.deepEqual(hit, { targetId: 'b', side: 'after' })
  const nextOrder = movePhoneAlbum(order, 'a', hit.targetId, hit.side)
  assert.deepEqual(nextOrder, ['b', 'a', 'c'])

  // Within cooldown window (< 90ms), jittering on any card must NOT trigger ping-pong swap
  const hyst = { lastSwapAt: 1000, lastTargetId: 'b', lastSwapX: 270, lastSwapY: 75 }
  assert.equal(
    pickPhoneAlbumDropTarget(275, 75, nextOrder, rects, 'a', {
      now: 1000 + PHONE_DRAG_SWAP_COOLDOWN_MS - 10,
      hysteresis: hyst
    }),
    null
  )

  // Even after cooldown, tiny jitter (< 16px) on the same recently swapped target stays locked
  assert.equal(
    pickPhoneAlbumDropTarget(276, 78, nextOrder, rects, 'a', {
      now: 1000 + PHONE_DRAG_SWAP_COOLDOWN_MS + 50,
      hysteresis: hyst
    }),
    null
  )
})

test('Inspector immediate detail derives synchronously and reuses verified gallery thumbnail before HD upgrade', () => {
  const baseThumb = 'https://ir-media.local/asset?path=inspect_fast&thumb=420&v=1'
  const fast640 = viewportThumbnailUrl(baseThumb, 420, 1, 24000)
  const mappedHit = 'https://ir-thumbnails-fast.invalid/cached.jpg'
  rememberRenderedCardThumb(fast640, mappedHit)

  try {
    const asset = {
      id: 42,
      path: 'X:/Gallery/hero.png',
      name: 'hero.png',
      extension: '.png',
      kind: 'image',
      sizeBytes: 24000,
      modifiedAt: 1700000000000,
      width: 1920,
      height: 1080,
      folderId: 1,
      favorite: true,
      hidden: false,
      hasAi: false,
      thumbUrl: baseThumb
    }
    const immediate = assetToImmediateDetail(asset)
    assert.equal(immediate.name, 'hero.png')
    assert.equal(immediate.width, 1920)
    assert.equal(immediate.height, 1080)
    assert.equal(immediate.favorite, true)
    assert.deepEqual(immediate.tags, [])

    // Must reuse already-painted gallery thumbnail URL (including virtual host hit) immediately (0ms first frame)
    assert.equal(resolveInspectorInstantThumb(immediate, 1), mappedHit)
    // Background HD preview uses host LRU-cached hd=1440 endpoint
    const hdUrl = resolveInspectorHdPreview(immediate)
    assert.ok(hdUrl)
    assert.equal(new URL(hdUrl).searchParams.get('hd'), '1440')
    assert.equal(new URL(hdUrl).searchParams.get('thumb'), null)
  } finally {
    clearRenderedCardThumb(fast640)
  }
})

test('1x10 ultra-tall vertical strips and large span cards select sharp HD tier while normal cards keep 640/800', () => {
  // Normal gallery cards must stay on fast 640/800 thumbnails (null HD override)
  const normalPhoto = { width: 1200, height: 1600, sizeBytes: 400_000 }
  assert.equal(resolveGalleryCardHdEdge(normalPhoto, 220, 293, 1, 'cover'), null)
  assert.equal(resolveGalleryCardHdEdge(normalPhoto, 220, 293, 1.5, 'cover'), null)
  assert.equal(resolveGalleryCardHdEdge(normalPhoto, 240, 320, 2, 'cover'), null)

  // Small original image (<= 800px long edge) never needs HD upgrade even on large card
  assert.equal(resolveGalleryCardHdEdge({ width: 400, height: 800 }, 220, 1400, 1.5, 'cover'), null)

  // Real-world 1-col x 10-row vertical portrait (e.g. 200x698px card displaying 1555x2200)
  // MUST trigger >= 1280 HD upgrade even at 1x or 1.25x DPI, both with and without metadata dimensions
  const portrait1555 = { width: 1555, height: 2200, sizeBytes: 2_100_000 }
  assert.ok((resolveGalleryCardHdEdge(portrait1555, 200, 698, 1, 'cover') ?? 0) >= 1280)
  assert.ok((resolveGalleryCardHdEdge(portrait1555, 200, 698, 1.25, 'cover') ?? 0) >= 1280)
  assert.ok((resolveGalleryCardHdEdge(portrait1555, 200, 698, 1.5, 'cover') ?? 0) >= 1600)

  const missingDimsPortrait = { sizeBytes: 2_100_000 }
  assert.ok((resolveGalleryCardHdEdge(missingDimsPortrait, 200, 698, 1, 'cover') ?? 0) >= 1600)
  assert.ok((resolveGalleryCardHdEdge(missingDimsPortrait, 200, 698, 1.25, 'cover') ?? 0) >= 1600)

  // 1-col x 10-row ultra-tall webtoon strip (220x1400px card displaying 1000x6000)
  const longStrip = { width: 1000, height: 6000, sizeBytes: 3_500_000 }
  assert.ok((resolveGalleryCardHdEdge(longStrip, 220, 1400, 1, 'cover') ?? 0) >= 1600)
  assert.ok((resolveGalleryCardHdEdge(longStrip, 220, 1400, 1.25, 'cover') ?? 0) >= 2048)
  assert.equal(resolveGalleryCardHdEdge(longStrip, 220, 1600, 2, 'cover'), 2560)

  // Large multi-column hero card also hits sharp HD tier
  const largeBanner = { width: 3200, height: 2400, sizeBytes: 4_000_000 }
  assert.ok((resolveGalleryCardHdEdge(largeBanner, 840, 630, 1.5, 'cover') ?? 0) >= 1600)

  // HD URL preserves exact identity key with 640/800 thumbnails so React never remounts the image slot
  const base = 'https://ir-media.local/asset?path=longstrip&thumb=420&v=2'
  const thumb800 = viewportThumbnailUrl(base, 800, 1, 3_500_000)
  const hd1600 = galleryHdPreviewUrl(base, 1600, 3_500_000)
  assert.equal(new URL(hd1600).searchParams.get('hd'), '1600')
  assert.equal(new URL(hd1600).searchParams.get('thumb'), null)
  assert.equal(isViewportThumbnail(thumb800), true)
  assert.equal(isViewportThumbnail(hd1600), false)
  assert.equal(isHdPreviewUrl(hd1600), true)
  assert.equal(isHdPreviewUrl(thumb800), false)
  assert.equal(viewportThumbnailIdentity(hd1600), viewportThumbnailIdentity(thumb800))
  assert.equal(viewportThumbnailIdentity(hd1600), viewportThumbnailIdentity(base))
})

test('pickMasonryCoreHitTarget uses responsive 4%-96% bounds while only guarding thin 4% outer edge jitter', () => {
  const assets = [1, 2, 3, 4].map(id => ({
    id,
    path: `X:/Drag/${id}.jpg`,
    name: `${id}.jpg`,
    extension: '.jpg',
    kind: 'image',
    sizeBytes: 120_000,
    modifiedAt: 1700000000000 - id * 1000,
    width: 1200,
    height: 1200,
    folderId: 1,
    favorite: false,
    hidden: false,
    hasAi: false,
    thumbUrl: `https://ir-media.local/asset?path=drag_${id}&thumb=420`
  }))
  const layout = computeMasonryLayout({
    assets,
    stageWidth: 960,
    scale: 200,
    showCaptions: false,
    cardSizes: {},
    mediaDims: {}
  })
  const dragGrid = startMasonryDrag(layout, '1')
  assert.ok(dragGrid)
  const neighbor = layout.positionsById.get('2')
  const selfBox = layout.positionsById.get('1')
  assert.ok(neighbor && selfBox)

  // A viewport slice can be empty in a gap. Tail placement still needs the full column.
  const x = neighbor.x + neighbor.w / 2
  const y = neighbor.y + neighbor.h + layout.gap
  const tail = pickMasonryCoreHitTarget(layout.ordered, dragGrid, x, y)
  assert.equal(tail?.hitId, 'tail')
  assert.deepEqual(pickMasonryCoreHitTarget([], dragGrid, x, y, undefined, layout.ordered), tail)
  const below = { id: 'later', box: { ...neighbor, y: y + layout.gap, row: neighbor.row + 5 } }
  assert.equal(pickMasonryCoreHitTarget([], dragGrid, x, y, undefined, [...layout.ordered, below]), null)

  assert.equal(DRAG_CORE_INSET_RATIO, 0.04)
  // Ultra-thin 0-4% / 96-100% edge jitter still guarded
  assert.equal(pickMasonryCoreHitTarget(layout.ordered, dragGrid, neighbor.x + neighbor.w * 0.02, neighbor.y + neighbor.h * 0.5), null)
  assert.equal(pickMasonryCoreHitTarget(layout.ordered, dragGrid, neighbor.x + neighbor.w * 0.98, neighbor.y + neighbor.h * 0.5), null)

  // Previously dead 8%-20% zone now responds immediately for snappy drag feel
  const responsiveEdgeHit = pickMasonryCoreHitTarget(layout.ordered, dragGrid, neighbor.x + neighbor.w * 0.1, neighbor.y + neighbor.h * 0.5)
  assert.ok(responsiveEdgeHit)
  assert.equal(responsiveEdgeHit.hitId, '2')

  // Dragged card's own slot must still return null
  assert.equal(pickMasonryCoreHitTarget(layout.ordered, dragGrid, selfBox.x + selfBox.w * 0.5, selfBox.y + selfBox.h * 0.5), null)

  // Center of neighbor hits neighbor slot cleanly
  const coreHit = pickMasonryCoreHitTarget(layout.ordered, dragGrid, neighbor.x + neighbor.w * 0.5, neighbor.y + neighbor.h * 0.5)
  assert.ok(coreHit)
  assert.equal(coreHit.hitId, '2')
  assert.equal(coreHit.target.col, neighbor.col)
  assert.equal(coreHit.target.row, neighbor.row)
})

test('arrangeByResolution caps spans strictly (col<=2, row<=6, 2-col<=4) while keeping crisp editorial rhythm', () => {
  const mk = (id, kind, width, height, sizeBytes) => ({
    id,
    path: `X:/Res/${id}.${kind === 'video' ? 'mp4' : 'jpg'}`,
    name: `item_${id}.${kind === 'video' ? 'mp4' : 'jpg'}`,
    extension: kind === 'video' ? '.mp4' : '.jpg',
    kind,
    width,
    height,
    sizeBytes,
    folderId: 1,
    favorite: false,
    hidden: false,
    hasAi: false,
    modifiedAt: 1700000000000 + id * 1000,
    thumbUrl: `https://ir-media.local/asset?path=res_${id}&thumb=420`
  })
  const assets = [
    mk(1, 'image', 640, 480, 90_000),             // small low-res
    mk(2, 'image', 3840, 2160, 6_500_000),        // 4K wide hero
    mk(3, 'image', 2160, 3240, 5_400_000),        // 3K portrait hero
    mk(4, 'image', 2400, 2400, 4_200_000),        // 2.4K square hero
    mk(5, 'video', 3840, 900, 8_000_000),         // ultra-wide video
    mk(6, 'image', 1920, 1080, 1_400_000),        // 1080p wide mid
    mk(7, 'image', 1080, 1920, 1_300_000),        // 1080p portrait mid
    mk(8, 'image', 1500, 1500, 1_100_000),        // square mid
    mk(9, 'image', undefined, undefined, 4_800_000), // missing dims, large file fallback
    mk(10, 'image', 720, 960, 140_000),           // compact portrait
    mk(11, 'image', 800, 600, 110_000),           // compact landscape
    mk(12, 'image', 512, 512, 70_000)             // compact square
  ]

  // Score ordering: 4K wide > 3K portrait > 2.4K square > small 640x480; missing-dims large file > tiny 512x512
  assert.ok(computeResolutionScore(assets[1]) > computeResolutionScore(assets[2]))
  assert.ok(computeResolutionScore(assets[2]) > computeResolutionScore(assets[3]))
  assert.ok(computeResolutionScore(assets[8]) > computeResolutionScore(assets[11]))

  const grid = gridGeometry(1180, 200)
  const arranged = arrangeByResolution(assets, grid, {}, 0)
  assert.equal(arranged.colCount, grid.colCount)
  assert.equal(arranged.rankedIds[0], '2', 'Highest resolution 4K hero must rank first')
  assert.equal(arranged.rankedIds[1], '3', 'Second highest 3K portrait must rank second')

  // Hard editorial size caps across EVERY single arranged card:
  // colSpan <= 2, rowSpan <= 6, and NEVER (colSpan === 2 && rowSpan >= 5)
  for (const [id, size] of Object.entries(arranged.sizes)) {
    assert.ok(size.colSpan >= 1 && size.colSpan <= 2, `Card ${id} colSpan ${size.colSpan} must be <= 2`)
    assert.ok(size.rowSpan >= 2 && size.rowSpan <= 6, `Card ${id} rowSpan ${size.rowSpan} must be <= 6`)
    assert.ok(!(size.colSpan === 2 && size.rowSpan >= 5), `Card ${id} must NEVER be an oversized 2x5/2x6/2x8 card, got ${size.colSpan}x${size.rowSpan}`)
  }

  // High-weight wide hero -> 2x3 or 2x4; high-weight portrait -> 1x5 or 1x6; square hero -> 2x4 max
  assert.equal(arranged.sizes['2'].colSpan, 2, '4K wide hero should get 2-col wide hero span')
  assert.ok(arranged.sizes['2'].rowSpan >= 3 && arranged.sizes['2'].rowSpan <= 4)
  assert.equal(arranged.sizes['3'].colSpan, 1, '3K portrait hero must stay strictly 1-col tall')
  assert.ok(arranged.sizes['3'].rowSpan >= 5 && arranged.sizes['3'].rowSpan <= 6, '3K portrait hero should be 1x5 or 1x6: ' + JSON.stringify(arranged.sizes['3']))
  assert.equal(arranged.sizes['4'].colSpan, 2, '2.4K square hero gets 2-col hero span capped at 2x4')
  assert.equal(arranged.sizes['4'].rowSpan, 4)
  assert.equal(arranged.sizes['1'].colSpan, 1, 'Small low-res card stays compact 1-col')
  assert.ok(arranged.sizes['1'].rowSpan <= 4)

  const uniqueSpans = new Set(Object.values(arranged.sizes).map(s => `${s.colSpan}x${s.rowSpan}`))
  assert.ok(uniqueSpans.size >= 3, 'Layout must have editorial variety across >= 3 distinct Bento spans: ' + [...uniqueSpans].join(', '))

  // Feed back into computeMasonryLayout and verify zero overlap + hard cap preservation + video floor
  const layout = computeMasonryLayout({
    assets,
    stageWidth: 1180,
    scale: 200,
    showCaptions: false,
    cardSizes: {},
    mediaDims: {},
    bentoSizes: arranged.sizes,
    bentoScope: { [arranged.colCount]: arranged.coordinates }
  })

  for (let i = 0; i < layout.ordered.length; i++) {
    const a = layout.ordered[i].box
    assert.ok(a.colSpan <= 2 && a.rowSpan <= 6 && !(a.colSpan === 2 && a.rowSpan >= 5),
      `Rendered box for ${layout.ordered[i].id} violated editorial cap: ${a.colSpan}x${a.rowSpan}`)
    for (let j = i + 1; j < layout.ordered.length; j++) {
      const b = layout.ordered[j].box
      const overlap = a.col < b.col + b.colSpan && b.col < a.col + a.colSpan && a.row < b.row + b.rowSpan && b.row < a.row + a.rowSpan
      assert.equal(overlap, false, `Arranged cards ${layout.ordered[i].id} and ${layout.ordered[j].id} must never overlap`)
    }
  }
  const heroBox = layout.positionsById.get('2')
  const lowResBox = layout.positionsById.get('12')
  const videoBox = layout.positionsById.get('5')
  assert.ok(heroBox && lowResBox && videoBox)
  assert.equal(heroBox.colSpan, 2, 'computeMasonryLayout must preserve 2-col hero span')
  assert.ok(heroBox.row <= lowResBox.row, '4K hero card must sit ahead of tiny 512x512 card')
  assert.ok(videoBox.h >= MIN_VIDEO_MEDIA_HEIGHT, `Ultra-wide video height ${videoBox.h} must stay >= ${MIN_VIDEO_MEDIA_HEIGHT}`)
})
