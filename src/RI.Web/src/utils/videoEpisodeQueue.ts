import type { Asset, AssetDetail } from '../types'

export interface ParsedEpisodeInfo {
  season: number | null
  episode: number | null
  badge: string
  cleanTitle: string
}

export interface EpisodeQueueItem {
  id: number
  path: string
  name: string
  thumbUrl?: string
  previewUrl?: string
  width?: number
  height?: number
  sizeBytes: number
  durationSec?: number
  seasonNumber: number | null
  episodeNumber: number | null
  episodeLabel: string
  displayTitle: string
}

export interface VideoEpisodeQueueResult {
  items: EpisodeQueueItem[]
  currentIndex: number
}

const YEAR_OR_RES_NUMBERS = new Set([480, 540, 720, 1080, 1440, 2160, 4320])

function isLikelyYearOrResolution(n: number): boolean {
  if (!Number.isFinite(n) || n < 0) return true
  if (YEAR_OR_RES_NUMBERS.has(n)) return true
  if (n >= 1900 && n <= 2099) return true
  return false
}

function stripExtension(fileName: string): string {
  return fileName.replace(/\.[^.\\/]+$/, '').trim()
}

function padEpisode(n: number): string {
  return n < 10 ? `0${n}` : String(n)
}

function cleanDisplayTitle(stem: string): string {
  const cleaned = stem
    .replace(/[\s._-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return cleaned || stem
}

/**
 * Parses common episode naming conventions such as:
 * S01E02, S1.E03, EP04, E05, 第01集, 第2话, 第3期, [06], (07), 08_title, 09.mp4.
 */
export function parseEpisodeInfo(fileName: string): ParsedEpisodeInfo {
  const stem = stripExtension(fileName).replace(/第([零〇一二两三四五六七八九十百]+)([集话話回])/g,(_,num:string,unit:string)=>{
    let total=0,digit=0
    for(const ch of num.replace(/两/g,'二').replace(/〇/g,'零')){
      if(ch==='十'||ch==='百'){total+=(digit||1)*(ch==='十'?10:100);digit=0}
      else digit=digit*10+'零一二三四五六七八九'.indexOf(ch)
    }
    return '第'+(total+digit)+unit
  })
  const cleanTitle = cleanDisplayTitle(stem)

  // 1. S01E02 / S1.E02 / S01_E02 / S01-E02
  const seasonEp = stem.match(/(?:^|[^a-zA-Z0-9])S(\d{1,2})\s*[._-]?\s*E(?:P)?(\d{1,4})(?=$|[^a-zA-Z0-9])/i)
  if (seasonEp) {
    const season = Number.parseInt(seasonEp[1], 10)
    const episode = Number.parseInt(seasonEp[2], 10)
    return {
      season,
      episode,
      badge: `S${padEpisode(season)}E${padEpisode(episode)}`,
      cleanTitle
    }
  }

  // 2. Chinese markers: 第01集 / 第2话 / 第03話 / 第4回 / 第5期 / 第6章
  const zhEp = stem.match(/第\s*(\d{1,4})\s*[集话話回期章节幕]/)
  if (zhEp) {
    const episode = Number.parseInt(zhEp[1], 10)
    return {
      season: null,
      episode,
      badge: `第${padEpisode(episode)}集`,
      cleanTitle
    }
  }

  // 3. Explicit EP / Episode / E marker with non-letter boundaries
  const epMarker = stem.match(/(?:^|[^a-zA-Z0-9])(?:EPISODE|EP|E)\s*[._-]?\s*(\d{1,4})(?=$|[^a-zA-Z0-9])/i)
  if (epMarker) {
    const episode = Number.parseInt(epMarker[1], 10)
    if (!isLikelyYearOrResolution(episode)) {
      return {
        season: null,
        episode,
        badge: `E${padEpisode(episode)}`,
        cleanTitle
      }
    }
  }

  // 4. Bracketed numeric index: [01], 【02】, (03)
  const bracketed = stem.match(/[\[\【\(]\s*(\d{1,4})\s*[\]\】\)]/)
  if (bracketed) {
    const episode = Number.parseInt(bracketed[1], 10)
    if (!isLikelyYearOrResolution(episode)) {
      return {
        season: null,
        episode,
        badge: `第${padEpisode(episode)}集`,
        cleanTitle
      }
    }
  }

  // 5. Leading or trailing separated number: "01_Opening", "Show - 02", "03"
  const leading = stem.match(/^(\d{1,4})(?:$|[\s._-]+)/)
  if (leading) {
    const episode = Number.parseInt(leading[1], 10)
    if (!isLikelyYearOrResolution(episode)) {
      return {
        season: null,
        episode,
        badge: `第${padEpisode(episode)}集`,
        cleanTitle
      }
    }
  }

  if(/^\d{6,}[-_.]\d+[-_.]\d+$/.test(stem)||/(?:^|[\s._-])(?:h|x)[. -]?26[45]$/i.test(stem))
    return {season:null,episode:null,badge:'',cleanTitle:fileName}
  const trailing = stem.replace(/(?:\s*\[[^\]]*[a-z][^\]]*\])+$/i,'').match(/(?:[\s._-]+|#)0*(\d{1,4})$/)
  if (trailing) {
    const episode = Number.parseInt(trailing[1], 10)
    if (!isLikelyYearOrResolution(episode)) {
      return {
        season: null,
        episode,
        badge: `第${padEpisode(episode)}集`,
        cleanTitle
      }
    }
  }

  return {
    season: null,
    episode: null,
    badge: '',
    cleanTitle
  }
}

const NATURAL_TOKEN_RE = /(\d+)|(\D+)/g

/** Deterministic natural sort comparator that orders numeric runs numerically (e.g. ep2 < ep10). */
export function compareNaturalNames(a: string, b: string): number {
  const ta = a.toLowerCase().match(NATURAL_TOKEN_RE) ?? [a.toLowerCase()]
  const tb = b.toLowerCase().match(NATURAL_TOKEN_RE) ?? [b.toLowerCase()]
  const len = Math.min(ta.length, tb.length)
  for (let i = 0; i < len; i++) {
    const partA = ta[i]
    const partB = tb[i]
    if (partA === partB) continue
    const numA = /^\d+$/.test(partA)
    const numB = /^\d+$/.test(partB)
    if (numA && numB) {
      const diff = Number(partA) - Number(partB)
      if (diff !== 0) return diff
      if (partA.length !== partB.length) return partA.length - partB.length
      continue
    }
    const cmp = partA.localeCompare(partB, 'zh-Hans-CN', { sensitivity: 'base' })
    if (cmp !== 0) return cmp
  }
  return ta.length - tb.length
}

export function compareEpisodeItems(a: EpisodeQueueItem, b: EpisodeQueueItem): number {
  const aHasEp = a.episodeNumber !== null
  const bHasEp = b.episodeNumber !== null
  if (aHasEp && bHasEp) {
    const sa = a.seasonNumber ?? 0
    const sb = b.seasonNumber ?? 0
    if (sa !== sb) return sa - sb
    if (a.episodeNumber !== b.episodeNumber) return a.episodeNumber! - b.episodeNumber!
  }
  const nameCmp = compareNaturalNames(a.name, b.name)
  if (nameCmp !== 0) return nameCmp
  return a.path.localeCompare(b.path)
}

function toQueueItem(
  asset: Pick<Asset, 'id' | 'path' | 'name' | 'thumbUrl' | 'width' | 'height' | 'sizeBytes'> & { previewUrl?: string },
  durations?: Readonly<Record<string, number>>
): EpisodeQueueItem {
  const parsed = parseEpisodeInfo(asset.name)
  const durationSec = durations?.[asset.path] ?? (asset.thumbUrl ? durations?.[asset.thumbUrl] : undefined)
  return {
    id: asset.id,
    path: asset.path,
    name: asset.name,
    thumbUrl: asset.thumbUrl,
    previewUrl: asset.previewUrl,
    width: asset.width,
    height: asset.height,
    sizeBytes: asset.sizeBytes,
    durationSec: typeof durationSec === 'number' && Number.isFinite(durationSec) && durationSec > 0 ? durationSec : undefined,
    seasonNumber: parsed.season,
    episodeNumber: parsed.episode,
    episodeLabel: parsed.badge,
    displayTitle: parsed.cleanTitle
  }
}

/**
 * Builds a naturally-sorted episode queue from the current browsing context's videos.
 */
export function buildVideoEpisodeQueue(
  contextAssets: readonly Asset[],
  currentAsset: Pick<Asset, 'id' | 'path' | 'name' | 'kind' | 'thumbUrl' | 'width' | 'height' | 'sizeBytes'> & { previewUrl?: string },
  durations?: Readonly<Record<string, number>>
): VideoEpisodeQueueResult {
  if (currentAsset.kind !== 'video') {
    return { items: [], currentIndex: -1 }
  }

  const byPath = new Map<string, EpisodeQueueItem>()
  for (const item of contextAssets) {
    if (item.kind !== 'video') continue
    const key = item.path.toLowerCase()
    if (!byPath.has(key)) {
      byPath.set(key, toQueueItem(item, durations))
    }
  }

  const currentKey = currentAsset.path.toLowerCase()
  const existingCurrent = byPath.get(currentKey)
  if (!existingCurrent) {
    byPath.set(currentKey, toQueueItem(currentAsset, durations))
  } else if (currentAsset.previewUrl && !existingCurrent.previewUrl) {
    byPath.set(currentKey, { ...existingCurrent, previewUrl: currentAsset.previewUrl })
  }

  const sorted = [...byPath.values()].sort(compareEpisodeItems)
  // Fill sequential fallback labels (#01, #02...) only for items that had no explicit episode badge
  const items = sorted.map((item, idx) => ({
    ...item,
    episodeLabel: item.episodeLabel || `#${padEpisode(idx + 1)}`
  }))
  const currentIndex = items.findIndex(item => item.path.toLowerCase() === currentKey)
  return { items, currentIndex }
}

export function isEpisodeAssetDetail(asset: AssetDetail | undefined): asset is AssetDetail {
  return Boolean(asset && asset.kind === 'video')
}
