import type { Asset } from '../types'
import type { CategoryAlbum } from './categoryAlbums'
import { audioCoverSources, normalizeAudioTrackInfo, type AudioMetaEntry } from './audioLibraryAggregation.ts'

export type Track = ReturnType<typeof normalizeAudioTrackInfo> & { sources: string[] }
export type Collection = { id: string; name: string; manual: boolean; tracks: Track[] }
const clean = (s: string) => s.normalize('NFKC').replace(/\s+/g, ' ').trim()
const key = (s: string) => clean(s).toLowerCase()
const known = (s: string) => !/^(?:未知(?:歌手|专辑|艺术家)?|unknown(?: artist| album)?|n\/a|[-?]+)?$/i.test(s)
export function leadArtist(s: string) {
  return known(s) ? clean(s).split(/[/、,&]|\b(?:feat|ft)\.?\s+/i)[0].trim() : ''
}
export function aggregateMusic(assets: readonly Asset[], meta: Record<string, AudioMetaEntry>,
  covers: Record<string, string>, groups: readonly CategoryAlbum[]) {
  const albums = new Map<string, Collection>(), artists = new Map<string, Collection>()
  const pending: Track[] = []
  const records = new Map<number, Track>()
  const byArtist = new Map<string,string>(), byAlbum = new Map<string,string>()
  const keys = new Map<number, [string,string]>()
  const add = (map: Map<string, Collection>, id: string, name: string, track: Track) => {
    if (!map.has(id)) map.set(id, { id, name, tracks: [], manual:false })
    map.get(id)!.tracks.push(track)
  }
  for (const asset of assets) {
    const info = normalizeAudioTrackInfo(asset, meta)
    const artist = leadArtist(info.artist)
    const album = known(clean(info.album)) ? clean(info.album) : ''
    const artistKey = key(artist), albumKey = album ? JSON.stringify([artistKey,key(album)]) : ''
    keys.set(asset.id,[artistKey,albumKey])
    const m = meta[asset.id]
    const custom = covers[asset.id] || m?.coverUrl
    const sources = audioCoverSources(asset.thumbUrl, m, covers[asset.id])
    const track = { ...info, sources }
    records.set(asset.id, track)
    if (!artist || !album) pending.push(track)
    if (artist) add(artists, 'artist:'+artistKey, artist, track)
    if (album) add(albums, 'album:'+albumKey, album, track)
    // Only borrow direct artwork, never propagate an inherited image to another group.
    const direct = sources[0]
    if (direct && artist && (!byArtist.has(artistKey) || custom)) byArtist.set(artistKey, direct)
    if (direct && album && (!byAlbum.has(albumKey) || custom)) byAlbum.set(albumKey, direct)
  }
  for (const [id, track] of records) {
    const [artist,album] = keys.get(id)!
    for (const url of [byAlbum.get(album), byArtist.get(artist)]) {
      if (url && !track.sources.includes(url)) track.sources.push(url)
    }
  }
  for (const group of groups) {
    if (!group.musicGroup) continue
    const map = group.musicGroup === 'album' ? albums : artists
    const tracks = group.assetIds.flatMap(id => records.get(id) ?? [])
    const ids = new Set(group.assetIds)
    for (const [id, auto] of map) {
      if (!auto.manual && key(auto.name) === key(group.name) && auto.tracks.some(t => ids.has(t.asset.id))) {
        tracks.push(...auto.tracks.filter(t => !ids.has(t.asset.id)))
        map.delete(id)
      }
    }
    map.set(group.id,{ id:group.id, name:group.name, manual:true, tracks })
  }
  const sorted = (map: Map<string,Collection>) => [...map.values()].sort((a,b) =>
    b.tracks.length - a.tracks.length || a.name.localeCompare(b.name,'zh'))
  const all = sorted(albums)
  return { albums:all.filter(a => a.manual || a.tracks.length >= 2),
    singles:all.filter(a => !a.manual && a.tracks.length === 1), artists:sorted(artists), pending }
}
