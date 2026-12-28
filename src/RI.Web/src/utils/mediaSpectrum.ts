interface SpectrumConnection {
  source: MediaElementAudioSourceNode
  analyser?: AnalyserNode
  connected: boolean
}

const mediaNodes = new WeakMap<HTMLMediaElement, SpectrumConnection>()
const unavailableMedia = new WeakSet<HTMLMediaElement>()
let audioContext: AudioContext | undefined
let pendingResume: Promise<void> | undefined

/** Resume during the initiating gallery/button gesture, before React mounts a new player. */
export function unlockMediaSpectrum(): void {
  try {
    audioContext ??= new AudioContext()
    if (audioContext.state !== 'running' && audioContext.state !== 'closed' && !pendingResume) {
      pendingResume = audioContext.resume().catch(() => {}).finally(() => { pendingResume = undefined })
    }
  } catch {
    // Web Audio is optional. The native media path is still intact.
  }
}

export function getMediaAnalyser(media: HTMLMediaElement): AnalyserNode | undefined {
  const existing = mediaNodes.get(media)
  if (existing) {
    const context = existing.source.context
    if (!existing.connected && context.state === 'running') {
      if (existing.analyser) {
        existing.analyser.connect(context.destination)
        existing.source.connect(existing.analyser)
      } else {
        existing.source.connect(context.destination)
      }
      existing.connected = true
    }
    return existing.connected ? existing.analyser : undefined
  }
  if (unavailableMedia.has(media)) return

  // Binding a source also reroutes audible output. Keep playback native until the
  // context is running and the browser has accepted the source in CORS mode.
  const context = audioContext
  const src = media.currentSrc
  if (!context || context.state !== 'running' || !src || media.readyState < 2) return
  try {
    const url = new URL(src, document.baseURI)
    const local = url.origin === 'https://ir-media.local'
    if (local ? media.crossOrigin !== 'anonymous' : url.origin !== location.origin || url.origin === 'null') return
  } catch {
    return
  }

  let analyser: AnalyserNode | undefined
  try {
    analyser = context.createAnalyser()
    analyser.fftSize = 2048
    analyser.smoothingTimeConstant = 0.66
    analyser.minDecibels = -85
    analyser.maxDecibels = -22
    analyser.connect(context.destination)
    const source = context.createMediaElementSource(media)
    try {
      source.connect(analyser)
    } catch {
      source.connect(context.destination)
      analyser.disconnect()
      mediaNodes.set(media, { source, connected: true })
      return
    }
    mediaNodes.set(media, { source, analyser, connected: true })
    return analyser
  } catch {
    analyser?.disconnect()
    unavailableMedia.add(media)
    return
  }
}

/** Virtualized video cards can replace the actual media element between frames. */
export function releaseDetachedMediaSpectrum(media: HTMLMediaElement | null) {
  if (!media || media.isConnected) return
  const connection = mediaNodes.get(media)
  if (!connection?.connected) return
  connection.source.disconnect()
  connection.analyser?.disconnect()
  connection.connected = false
}

// Six octaves with two bars per octave.
export const spectrumEdges = [45, 70, 110, 165, 250, 380, 580, 880, 1320, 2000, 3000, 4600, 7100]

export function bandLevel(bins: Uint8Array, binWidth: number, band: number): number {
  const start = Math.max(1, Math.floor(spectrumEdges[band] / binWidth))
  const end = Math.min(bins.length, Math.max(start + 1, Math.floor(spectrumEdges[band + 1] / binWidth)))
  let peak = 0
  let sum = 0
  for (let i = start; i < end; i++) {
    peak = Math.max(peak, bins[i])
    sum += bins[i]
  }
  return (0.74 * peak + 0.26 * sum / Math.max(1, end - start)) / 255
}

