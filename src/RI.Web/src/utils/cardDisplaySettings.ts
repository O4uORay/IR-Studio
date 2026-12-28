export interface PersistedCardDisplaySettings {
  hoverInfoImage: boolean
  hoverInfoVideo: boolean
  hoverInfoAudio: boolean
  showMediaBadges: boolean
}

export const CARD_DISPLAY_STORAGE_KEY = 'ir-studio-card-display-v1'

export const DEFAULT_CARD_DISPLAY_SETTINGS: PersistedCardDisplaySettings = {
  hoverInfoImage: false,
  hoverInfoVideo: true,
  hoverInfoAudio: true,
  showMediaBadges: true
}

export function normalizeCardDisplaySettings(raw: unknown): PersistedCardDisplaySettings {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_CARD_DISPLAY_SETTINGS }
  const obj = raw as Partial<PersistedCardDisplaySettings>
  return {
    hoverInfoImage: typeof obj.hoverInfoImage === 'boolean' ? obj.hoverInfoImage : DEFAULT_CARD_DISPLAY_SETTINGS.hoverInfoImage,
    hoverInfoVideo: typeof obj.hoverInfoVideo === 'boolean' ? obj.hoverInfoVideo : DEFAULT_CARD_DISPLAY_SETTINGS.hoverInfoVideo,
    hoverInfoAudio: typeof obj.hoverInfoAudio === 'boolean' ? obj.hoverInfoAudio : DEFAULT_CARD_DISPLAY_SETTINGS.hoverInfoAudio,
    showMediaBadges: typeof obj.showMediaBadges === 'boolean' ? obj.showMediaBadges : DEFAULT_CARD_DISPLAY_SETTINGS.showMediaBadges
  }
}

export function shouldShowCardHoverInfo(
  kind: 'image' | 'video' | 'audio' | string,
  settings: PersistedCardDisplaySettings
): boolean {
  if (kind === 'image') return settings.hoverInfoImage
  if (kind === 'video') return settings.hoverInfoVideo
  if (kind === 'audio') return settings.hoverInfoAudio
  return false
}
