import type { Asset } from '../../types.ts'
import { audioCoverUrl, normalizeAudioTrackInfo, parseArtistTitleFromFilename,
  UNKNOWN_ARTIST_LABEL, type AudioMetaEntry } from '../audioLibraryAggregation.ts'
import { formatDuration } from '../colorAndMedia.ts'
import { tr } from '../uiLanguage.ts'

export type WallAudio = Readonly<Record<string, AudioMetaEntry | undefined>>
export type WallCovers = Readonly<Record<string, string>>

// Browsing, focus and transport must agree on the track. Never use artwork
// as a stream URL or convert a user-entered title through the UI dictionary.
export function wallTrack(asset:Asset, metadata:WallAudio, covers:WallCovers) {
  if (asset.kind === 'audio') {
    const track = normalizeAudioTrackInfo(asset, metadata)
    const cover = audioCoverUrl(asset.thumbUrl,metadata[asset.id],covers[asset.id])
    return {cover,title:track.title,artist:track.artist===UNKNOWN_ARTIST_LABEL?tr('未知歌手'):track.artist}
  }
  const stem = parseArtistTitleFromFilename(asset.name)
  const format = asset.extension.replace(/^\./,'').toUpperCase()
  const duration = asset.durationSec ? formatDuration(asset.durationSec) : ''
  return {cover:asset.thumbUrl,title:asset.audioTitle?.trim()||stem.title,
    artist:asset.artist?.trim()||stem.artist||[format,duration].filter(Boolean).join(' · ')||tr('视频')}
}
