import type { Asset } from '../types'

export type CategoryMediaType = 'image' | 'video' | 'audio'
export type MusicGroupType = 'album' | 'artist'

export const MUSIC_ROOT_ID = 'music-root'

export const MUSIC_GROUP_LABELS: Record<MusicGroupType, string> = {
  album: '专辑',
  artist: '歌手'
}

export interface CategoryAlbum {
  id: string
  name: string
  mediaType?: CategoryMediaType
  musicGroup?: MusicGroupType
  parentId?: string
  assetIds: number[]
  createdAt: number
  updatedAt: number
}

export interface PersistedCategoryAlbums {
  albums: CategoryAlbum[]
}

export const CATEGORY_ALBUMS_STORAGE_KEY = 'ir-studio-category-albums-v1'

export const MEDIA_CATEGORY_TREE_STORAGE_KEY = 'ir-studio-media-category-tree-v1'

export function readCollapsedCategoryIds(raw: unknown): Set<string> {
  const collapsed = (raw as { collapsed?: unknown } | null)?.collapsed
  if (!Array.isArray(collapsed)) return new Set()
  return new Set(collapsed.filter((id): id is string => typeof id === 'string').map(id => id.trim()).filter(Boolean))
}

function validAssetIds(ids: readonly number[]): number[] {
  return [...new Set(ids.filter(id => Number.isSafeInteger(id) && id > 0))]
}

export function sanitizeCategoryAlbums(raw: unknown): CategoryAlbum[] {
  if (!raw || typeof raw !== 'object') return []
  const list = Array.isArray(raw)
    ? raw
    : Array.isArray((raw as Partial<PersistedCategoryAlbums>).albums)
      ? (raw as Partial<PersistedCategoryAlbums>).albums!
      : []
  const seenIds = new Set<string>()
  const result: CategoryAlbum[] = []
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Partial<CategoryAlbum>
    const id = typeof rec.id === 'string' && rec.id.trim().length > 0 ? rec.id.trim() : ''
    const name = typeof rec.name === 'string' && rec.name.trim().length > 0 ? rec.name.trim() : ''
    if (!id || !name || seenIds.has(id)) continue
    seenIds.add(id)
    const assetIds = Array.isArray(rec.assetIds) ? validAssetIds(rec.assetIds) : []
    const createdAt = typeof rec.createdAt === 'number' && Number.isFinite(rec.createdAt) ? rec.createdAt : 0
    const updatedAt = typeof rec.updatedAt === 'number' && Number.isFinite(rec.updatedAt) ? rec.updatedAt : createdAt
    const album: CategoryAlbum = { id, name, assetIds, createdAt, updatedAt }
    if (id === MUSIC_ROOT_ID) {
      album.name = '音乐'
      album.mediaType = 'audio'
    } else if (rec.musicGroup === 'album' || rec.musicGroup === 'artist') {
      album.mediaType = 'audio'
      album.musicGroup = rec.musicGroup
      album.parentId = MUSIC_ROOT_ID
    } else if (rec.mediaType === 'image' || rec.mediaType === 'audio' || rec.mediaType === 'video') {
      album.mediaType = rec.mediaType
      if (typeof rec.parentId === 'string' && rec.parentId.trim()) album.parentId = rec.parentId.trim()
    }
    result.push(album)
  }
  // Repair broken links without discarding the saved category or any memberships.
  const byId = new Map(result.map(album => [album.id, album]))
  const musicMembers = new Set(byId.get(MUSIC_ROOT_ID)?.assetIds)
  for (const album of result) {
    if (album.musicGroup) {
      album.assetIds = album.assetIds.filter(id => musicMembers.has(id))
    } else if (album.parentId === MUSIC_ROOT_ID || byId.get(album.parentId ?? '')?.musicGroup) {
      delete album.parentId
    }
  }
  const checked = new Set<string>()
  for (const album of result) {
    if (album.musicGroup) continue
    let current = album
    const path = new Set<string>()
    while (current.parentId && !checked.has(current.id)) {
      path.add(current.id)
      const parent = byId.get(current.parentId)
      if (!parent || parent.mediaType !== current.mediaType || path.has(parent.id)) {
        delete current.parentId
        break
      }
      current = parent
    }
    for (const id of path) checked.add(id)
  }
  return result
}

export function serializeCategoryAlbums(albums: readonly CategoryAlbum[]): PersistedCategoryAlbums {
  return {
    albums: albums.map(album => ({ ...album, assetIds: [...album.assetIds] }))
  }
}

export function createCategoryAlbum(
  albums: readonly CategoryAlbum[],
  name: string,
  now = Date.now(),
  initialAssetIds: readonly number[] = [],
  location?: { mediaType: CategoryMediaType; parentId?: string }
): { albums: CategoryAlbum[]; created: CategoryAlbum } | null {
  const trimmed = name.trim()
  if (!trimmed) return null
  if (location?.parentId !== undefined && !albums.some(album =>
    album.id === location.parentId && album.mediaType === location.mediaType
  )) return null
  const existingIds = new Set(albums.map(a => a.id))
  let id = `ca-${now.toString(36)}`
  let suffix = 1
  while (existingIds.has(id)) {
    id = `ca-${now.toString(36)}-${suffix++}`
  }
  const created: CategoryAlbum = {
    id,
    name: trimmed,
    ...location,
    assetIds: validAssetIds(initialAssetIds),
    createdAt: now,
    updatedAt: now
  }
  return { albums: [...albums, created], created }
}

export function renameCategoryAlbum(
  albums: readonly CategoryAlbum[],
  albumId: string,
  nextName: string,
  now = Date.now()
): CategoryAlbum[] {
  const trimmed = nextName.trim()
  if (!trimmed) return [...albums]
  let changed = false
  const next = albums.map(album => {
    if (album.id !== albumId) return album
    if (album.name === trimmed) return album
    changed = true
    return { ...album, name: trimmed, updatedAt: now }
  })
  return changed ? next : [...albums]
}

export function deleteCategoryAlbum(albums: readonly CategoryAlbum[], albumId: string): CategoryAlbum[] {
  const children = new Map<string, string[]>()
  for (const album of albums) {
    if (!album.parentId) continue
    const siblings = children.get(album.parentId)
    if (siblings) siblings.push(album.id)
    else children.set(album.parentId, [album.id])
  }
  const removed = new Set([albumId])
  for (const id of removed) {
    for (const child of children.get(id) ?? []) removed.add(child)
  }
  return albums.filter(album => !removed.has(album.id))
}

export function addAssetsToCategoryAlbum(
  albums: readonly CategoryAlbum[],
  targetAlbumId: string,
  assetIds: readonly number[],
  now = Date.now()
): { albums: CategoryAlbum[]; addedCount: number } {
  const target = albums.find(album => album.id === targetAlbumId)
  if (!target) return { albums: [...albums], addedCount: 0 }
  const merged = new Set(target.assetIds)
  const previousSize = merged.size
  for (const id of validAssetIds(assetIds)) merged.add(id)
  const addedCount = merged.size - previousSize
  if (!addedCount) return { albums: [...albums], addedCount }
  const updated = { ...target, assetIds: [...merged], updatedAt: now }
  return { albums: albums.map(album => album === target ? updated : album), addedCount }
}

export function removeAssetsFromCategoryAlbum(
  albums: readonly CategoryAlbum[],
  albumId: string,
  assetIds: readonly number[],
  now = Date.now()
): { albums: CategoryAlbum[]; removedCount: number } {
  const removeSet = new Set(assetIds)
  if (!removeSet.size) return { albums: [...albums], removedCount: 0 }
  let removedCount = 0
  const next = albums.map(album => {
    if (album.id !== albumId) return album
    const filtered = album.assetIds.filter(id => !removeSet.has(id))
    removedCount = album.assetIds.length - filtered.length
    return removedCount > 0 ? { ...album, assetIds: filtered, updatedAt: now } : album
  })
  return { albums: removedCount > 0 ? next : [...albums], removedCount }
}

export function pruneCategoryAlbumAssets(
  albums: readonly CategoryAlbum[],
  removedIds: ReadonlySet<number>,
  now = Date.now()
): CategoryAlbum[] {
  if (!removedIds.size) return [...albums]
  let changed = false
  const next = albums.map(album => {
    const filtered = album.assetIds.filter(id => !removedIds.has(id))
    if (filtered.length === album.assetIds.length) return album
    changed = true
    return { ...album, assetIds: filtered, updatedAt: now }
  })
  return changed ? next : [...albums]
}

export function changeMusicMembership(
  albums: readonly CategoryAlbum[],
  assets: readonly Pick<Asset, 'id' | 'kind'>[],
  action: 'add' | 'remove',
  now = Date.now()
): { albums: CategoryAlbum[]; changedCount: number } {
  const ids = validAssetIds(assets.filter(asset => asset.kind === 'audio').map(asset => asset.id))
  if (!ids.length) return { albums: [...albums], changedCount: 0 }
  if (action === 'add') {
    if (!albums.some(album => album.id === MUSIC_ROOT_ID)) {
      const root: CategoryAlbum = {
        id: MUSIC_ROOT_ID, name: '音乐', mediaType: 'audio',
        assetIds: ids, createdAt: now, updatedAt: now
      }
      return { albums: [...albums, root], changedCount: ids.length }
    }
    const added = addAssetsToCategoryAlbum(albums, MUSIC_ROOT_ID, ids, now)
    return { albums: added.albums, changedCount: added.addedCount }
  }

  const removed = removeAssetsFromCategoryAlbum(albums, MUSIC_ROOT_ID, ids, now)
  const removing = new Set(ids)
  const remaining = removed.albums.map(album => {
    if (!album.musicGroup) return album
    const assetIds = album.assetIds.filter(id => !removing.has(id))
    return assetIds.length === album.assetIds.length ? album : { ...album, assetIds, updatedAt: now }
  })
  return { albums: remaining, changedCount: removed.removedCount }
}

export function createMusicGroup(
  albums: readonly CategoryAlbum[],
  musicGroup: MusicGroupType,
  name: string,
  now = Date.now()
): ReturnType<typeof createCategoryAlbum> {
  const created = createCategoryAlbum(albums, name, now, [], { mediaType: 'audio' })
  if (!created) return null
  const group = { ...created.created, musicGroup, parentId: MUSIC_ROOT_ID }
  return { albums: [...albums, group], created: group }
}

export function addAssetsToMusicGroup(
  albums: readonly CategoryAlbum[],
  targetAlbumId: string,
  assetIds: readonly number[],
  now = Date.now()
): ReturnType<typeof addAssetsToCategoryAlbum> {
  const root = albums.find(album => album.id === MUSIC_ROOT_ID)
  const target = albums.find(album => album.id === targetAlbumId)
  if (!root || !target?.musicGroup) return { albums: [...albums], addedCount: 0 }
  const members = new Set(root.assetIds)
  return addAssetsToCategoryAlbum(albums, targetAlbumId, assetIds.filter(id => members.has(id)), now)
}

export const VIDEO_SCREENSHOT_ALBUM_NAME = '视频截图'
export const VIDEO_GIF_ALBUM_NAME = '导出 GIF'

/**
 * Ensures a top-level playlist-style category album with the given name exists
 * and appends the newly exported asset ID without duplicating existing entries.
 */
export function ensureNamedCategoryAlbumAndAdd(
  albums: readonly CategoryAlbum[],
  albumName: string,
  assetId: number,
  now = Date.now()
): CategoryAlbum[] {
  const trimmed = albumName.trim()
  if (!trimmed || !Number.isSafeInteger(assetId) || assetId <= 0) return [...albums]
  const existing = albums.find(album => !album.mediaType && album.name === trimmed)
  if (existing) {
    return addAssetsToCategoryAlbum(albums, existing.id, [assetId], now).albums
  }
  const created = createCategoryAlbum(albums, trimmed, now, [assetId])
  return created ? created.albums : [...albums]
}
