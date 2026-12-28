import type { Asset } from '../types'

export const UNKNOWN_ARTIST_LABEL = '未知歌手'
export const UNKNOWN_ALBUM_LABEL = '未知专辑'

export interface AudioMetaEntry {
  hasArtwork?: boolean
  coverPath?: string | null
  coverUrl?: string | null
  folderCover?: string | null
  title?: string | null
  artist?: string | null
  album?: string | null
  durationSec?: number | null
  playbackDuration?: number
}

// The host gives every track a media URL for playback, even when the shell
// cannot extract a thumbnail. Only use it as artwork after reading the tags.
// Standalone image sources (e.g. an imported data URL) need no such probe.
function embeddedArtwork(thumb: string | undefined, meta?: AudioMetaEntry): string | undefined {
  if (!thumb || meta?.hasArtwork === false) return undefined
  if (meta?.hasArtwork || !thumb.startsWith('https://ir-media.local/asset?')) return thumb
  return undefined
}

export function audioCoverUrl(thumb: string | undefined, meta?: AudioMetaEntry, custom?: string): string | undefined {
  return custom || meta?.coverUrl || embeddedArtwork(thumb, meta) || meta?.folderCover || undefined
}

export function audioCoverSources(thumb: string | undefined, meta?: AudioMetaEntry, custom?: string): string[] {
  return [custom || meta?.coverUrl, embeddedArtwork(thumb, meta), meta?.folderCover]
    .filter((src): src is string => Boolean(src))
}

export interface NormalizedAudioTrack {
  asset: Asset
  title: string
  artist: string
  album: string
  durationSec?: number
}

export interface AudioAlbumGroup {
  key: string
  name: string
  artist: string
  tracks: Asset[]
  coverAsset?: Asset
  totalDurationSec: number
}

export interface AudioArtistGroup {
  key: string
  name: string
  albumCount: number
  tracks: Asset[]
  coverAsset?: Asset
}

function stripExt(name: string): string {
  return name.replace(/\.[^.\\/]+$/, '').trim()
}

/**
 * Lightweight fallback parser for common "Artist - Title" filenames when audio tags are missing.
 */
export function parseArtistTitleFromFilename(fileName: string): { artist?: string; title: string } {
  const stem = stripExt(fileName)
  // Strip optional leading track number like "01. " or "02 - "
  const withoutTrackNo = stem.replace(/^\d{1,3}\s*[.)、]\s*/, '').trim()
  const sepMatch = withoutTrackNo.match(/^(.+?)\s+[-–—]\s+(.+)$/)
  const bracket = withoutTrackNo.match(/^【([^】]+)】(.+)$/)
  if (bracket) return { artist: bracket[1].trim(), title: bracket[2].trim() }
  if (sepMatch) {
    const left = sepMatch[1].trim()
    const right = sepMatch[2].trim()
    if (left.length > 0 && right.length > 0 && !/^\d{1,3}$/.test(left)) {
      return { artist: left, title: right }
    }
  }
  return { title: withoutTrackNo || stem || fileName }
}

export function normalizeAudioTrackInfo(
  asset: Asset,
  metadataById?: Readonly<Record<string, AudioMetaEntry | undefined>>
): NormalizedAudioTrack {
  const extra = metadataById?.[String(asset.id)]
  const fallback = parseArtistTitleFromFilename(asset.name)
  const rawTitle = (extra?.title === undefined ? asset.audioTitle : extra.title)?.trim()
  const rawArtist = (extra?.artist === undefined ? asset.artist : extra.artist)?.trim()
  const rawAlbum = (extra?.album === undefined ? asset.album : extra.album)?.trim()
  const dur = extra?.durationSec ?? asset.durationSec

  return {
    asset,
    title: rawTitle || fallback.title,
    artist: rawArtist || fallback.artist || UNKNOWN_ARTIST_LABEL,
    album: rawAlbum || UNKNOWN_ALBUM_LABEL,
    durationSec: typeof dur === 'number' && Number.isFinite(dur) && dur > 0 ? dur : undefined
  }
}

export function aggregateAudioByAlbum(
  assets: readonly Asset[],
  metadataById?: Readonly<Record<string, AudioMetaEntry | undefined>>,
  audioCovers?: Readonly<Record<string, string>>
): AudioAlbumGroup[] {
  const groups = new Map<string, {
    key: string
    name: string
    artists: Map<string, number>
    tracks: Asset[]
    coverAsset?: Asset
    totalDurationSec: number
  }>()

  for (const asset of assets) {
    if (asset.kind !== 'audio') continue
    const info = normalizeAudioTrackInfo(asset, metadataById)
    const key = info.album.toLowerCase()
    let group = groups.get(key)
    if (!group) {
      group = {
        key,
        name: info.album,
        artists: new Map(),
        tracks: [],
        totalDurationSec: 0
      }
      groups.set(key, group)
    }
    group.tracks.push(asset)
    if (info.durationSec) group.totalDurationSec += info.durationSec
    group.artists.set(info.artist, (group.artists.get(info.artist) ?? 0) + 1)
    if (!group.coverAsset && audioCoverUrl(asset.thumbUrl, metadataById?.[asset.id], audioCovers?.[asset.id])) {
      group.coverAsset = asset
    }
  }

  return [...groups.values()]
    .map(g => {
      const artistEntries = [...g.artists.entries()].sort((a, b) => b[1] - a[1])
      const primaryArtist = artistEntries.length > 1 && artistEntries[0][0] !== UNKNOWN_ARTIST_LABEL
        ? (artistEntries.length > 2 ? `${artistEntries[0][0]} 等` : artistEntries[0][0])
        : (artistEntries[0]?.[0] ?? UNKNOWN_ARTIST_LABEL)
      const sortedTracks = [...g.tracks].sort((a, b) =>
        a.name.localeCompare(b.name, 'zh-Hans-CN', { numeric: true, sensitivity: 'base' })
      )
      return {
        key: g.key,
        name: g.name,
        artist: primaryArtist,
        tracks: sortedTracks,
        coverAsset: g.coverAsset ?? sortedTracks[0],
        totalDurationSec: Math.round(g.totalDurationSec)
      }
    })
    .sort((a, b) => {
      // Keep unknown album at the bottom; otherwise sort by track count desc then name
      const aUnknown = a.name === UNKNOWN_ALBUM_LABEL ? 1 : 0
      const bUnknown = b.name === UNKNOWN_ALBUM_LABEL ? 1 : 0
      if (aUnknown !== bUnknown) return aUnknown - bUnknown
      if (b.tracks.length !== a.tracks.length) return b.tracks.length - a.tracks.length
      return a.name.localeCompare(b.name, 'zh-Hans-CN', { numeric: true, sensitivity: 'base' })
    })
}

export function aggregateAudioByArtist(
  assets: readonly Asset[],
  metadataById?: Readonly<Record<string, AudioMetaEntry | undefined>>,
  audioCovers?: Readonly<Record<string, string>>
): AudioArtistGroup[] {
  const groups = new Map<string, {
    key: string
    name: string
    albumKeys: Set<string>
    tracks: Asset[]
    coverAsset?: Asset
  }>()

  for (const asset of assets) {
    if (asset.kind !== 'audio') continue
    const info = normalizeAudioTrackInfo(asset, metadataById)
    const key = info.artist.toLowerCase()
    let group = groups.get(key)
    if (!group) {
      group = {
        key,
        name: info.artist,
        albumKeys: new Set(),
        tracks: []
      }
      groups.set(key, group)
    }
    group.tracks.push(asset)
    if (info.album !== UNKNOWN_ALBUM_LABEL) group.albumKeys.add(info.album.toLowerCase())
    if (!group.coverAsset && audioCoverUrl(asset.thumbUrl, metadataById?.[asset.id], audioCovers?.[asset.id])) {
      group.coverAsset = asset
    }
  }

  return [...groups.values()]
    .map(g => ({
      key: g.key,
      name: g.name,
      albumCount: Math.max(g.albumKeys.size, g.tracks.length > 0 ? 1 : 0),
      tracks: g.tracks,
      coverAsset: g.coverAsset ?? g.tracks[0]
    }))
    .sort((a, b) => {
      const aUnknown = a.name === UNKNOWN_ARTIST_LABEL ? 1 : 0
      const bUnknown = b.name === UNKNOWN_ARTIST_LABEL ? 1 : 0
      if (aUnknown !== bUnknown) return aUnknown - bUnknown
      if (b.tracks.length !== a.tracks.length) return b.tracks.length - a.tracks.length
      return a.name.localeCompare(b.name, 'zh-Hans-CN', { numeric: true, sensitivity: 'base' })
    })
}

/** A gallery card, inspector and player may mount together. Read each track
 * once per refresh. A superseded reply must never replace more recent art. */
export async function requestAudioMetadata(
  ids: readonly number[], requested: Map<number, number>, revision: number,
  load: (ids: number[]) => Promise<Record<string, AudioMetaEntry>>,
  commit: (batch: Record<string, AudioMetaEntry>) => void
): Promise<void> {
  const missing: number[] = []
  for (const id of ids) {
    if (requested.get(id) === revision) continue
    requested.set(id, revision)
    missing.push(id)
  }
  for (let start = 0; start < missing.length; start += 160) {
    const part = missing.slice(start, start + 160).filter(id => requested.get(id) === revision)
    if (!part.length) continue
    const batch = await load(part).catch(() => null)
    const ready: Record<string, AudioMetaEntry> = {}
    for (const id of part) {
      if (requested.get(id) !== revision) continue
      if (batch?.[id]) ready[id] = batch[id]
      else requested.delete(id)
    }
    if (Object.keys(ready).length) commit(ready)
  }
}

/** Live playback can resolve a duration even when the file has no duration tag. */
export function mergeTrackMetadata(previous: Record<string,AudioMetaEntry>, batch: Record<string,AudioMetaEntry>,
  overrides: Record<string,AudioMetaEntry>): Record<string,AudioMetaEntry> {
  const next = { ...previous }
  for (const [id, meta] of Object.entries(batch)) {
    const merged = { ...meta, ...overrides[id] }
    // An earlier title or cover edit may have captured old filesystem facts.
    // Embedded artwork and adjacent images always come from the latest scan.
    if (meta.hasArtwork !== undefined) merged.hasArtwork = meta.hasArtwork
    if (meta.folderCover !== undefined) merged.folderCover = meta.folderCover
    const measured = previous[id]?.playbackDuration
    if (measured && (!merged.durationSec || Math.abs(merged.durationSec - measured) < .1)) {
      merged.durationSec = measured
      merged.playbackDuration = measured
    }
    next[id] = merged
  }
  return next
}
