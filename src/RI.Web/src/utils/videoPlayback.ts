export function createVideoPlaybackState() {
  let playingAssetId: number | null = null
  const listeners = new Set<() => void>()
  return {
    getPlayingAssetId: () => playingAssetId,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    setPlayingAssetId(id: number | null) {
      if (id === playingAssetId) return
      playingAssetId = id
      for (const listener of listeners) listener()
    }
  }
}

export type VideoPlaybackState = ReturnType<typeof createVideoPlaybackState>
