import type { NotebookAlarmSoundConfig } from './notebookModel'

export const DEFAULT_ALARM_DURATION_SEC = 30
const STOP_FADE_MS = 150

export interface AlarmSoundEngineOptions {
  durationSec?: number
  createAudioContext?: () => AudioContext | null
  createAudioElement?: (src: string) => HTMLAudioElement
  onStateChange?: (playing: boolean) => void
}

export interface AlarmSoundEngine {
  start: (config?: NotebookAlarmSoundConfig) => Promise<'default' | 'custom'>
  stop: () => void
  isPlaying: () => boolean
  dispose: () => void
}

// Warm Japanese lofi-ambient chord progression (Cmaj9 -> Am9 -> Fmaj9 -> G6sus4)
const CHORD_PROGRESSION_HZ: ReadonlyArray<{
  bass: number
  pad: readonly number[]
  arp: readonly number[]
  chime: number
}> = [
  { bass: 130.81, pad: [261.63, 329.63, 392.0, 493.88, 587.33], arp: [523.25, 659.25, 783.99, 987.77], chime: 1567.98 },
  { bass: 110.0, pad: [220.0, 261.63, 329.63, 392.0, 493.88], arp: [440.0, 523.25, 659.25, 783.99], chime: 1318.51 },
  { bass: 87.31, pad: [174.61, 220.0, 261.63, 329.63, 392.0], arp: [349.23, 440.0, 523.25, 659.25], chime: 1046.5 },
  { bass: 98.0, pad: [196.0, 246.94, 293.66, 329.63, 440.0], arp: [392.0, 493.88, 587.33, 659.25], chime: 1174.66 }
]

function defaultCreateAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null
  const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctx) return null
  try {
    return new Ctx()
  } catch {
    return null
  }
}

function defaultCreateAudioElement(src: string): HTMLAudioElement {
  const audio = new Audio(src)
  audio.crossOrigin = 'anonymous'
  audio.loop = true
  audio.preload = 'auto'
  return audio
}

/**
 * Pure offline 30-second gentle Japanese time-sense progressive alarm engine.
 * Blends warm Rhodes electric piano chords, soft plucked guitar harmonics,
 * subtle bass pulse, delicate wooden clock ticks, and wind chime shimmer.
 * Supports custom local audio override with automatic silent fallback to built-in synth.
 */
export function createAlarmSoundEngine(options: AlarmSoundEngineOptions = {}): AlarmSoundEngine {
  const durationSec = Math.max(2, options.durationSec ?? DEFAULT_ALARM_DURATION_SEC)
  const makeCtx = options.createAudioContext ?? defaultCreateAudioContext
  const makeAudio = options.createAudioElement ?? defaultCreateAudioElement

  let playing = false
  let activeCtx: AudioContext | null = null
  let activeMaster: GainNode | null = null
  let activeCustomAudio: HTMLAudioElement | null = null
  let stopTimer: ReturnType<typeof setTimeout> | null = null
  let customFadeTimer: ReturnType<typeof setInterval> | null = null
  let sessionToken = 0

  const emit = (next: boolean) => {
    if (playing !== next) {
      playing = next
      options.onStateChange?.(next)
    }
  }

  const clearTimers = () => {
    if (stopTimer !== null) {
      clearTimeout(stopTimer)
      stopTimer = null
    }
    if (customFadeTimer !== null) {
      clearInterval(customFadeTimer)
      customFadeTimer = null
    }
  }

  const teardownSynthImmediate = (ctx: AudioContext | null) => {
    if (!ctx) return
    try {
      void ctx.close()
    } catch { /* ignore */ }
  }

  const stop = () => {
    sessionToken += 1
    clearTimers()

    if (activeCustomAudio) {
      const audio = activeCustomAudio
      activeCustomAudio = null
      try {
        const startVol = audio.volume
        const steps = 6
        let step = 0
        const fade = setInterval(() => {
          step += 1
          try {
            audio.volume = Math.max(0, startVol * (1 - step / steps))
          } catch { /* ignore */ }
          if (step >= steps) {
            clearInterval(fade)
            try {
              audio.pause()
              audio.removeAttribute('src')
              audio.load()
            } catch { /* ignore */ }
          }
        }, Math.max(15, Math.floor(STOP_FADE_MS / steps)))
      } catch {
        try { audio.pause() } catch { /* ignore */ }
      }
    }

    if (activeCtx && activeMaster) {
      const ctx = activeCtx
      const master = activeMaster
      activeCtx = null
      activeMaster = null
      try {
        const now = ctx.currentTime
        master.gain.cancelScheduledValues(now)
        master.gain.setValueAtTime(Math.max(0.0001, master.gain.value), now)
        master.gain.linearRampToValueAtTime(0.0001, now + STOP_FADE_MS / 1000)
        setTimeout(() => teardownSynthImmediate(ctx), STOP_FADE_MS + 40)
      } catch {
        teardownSynthImmediate(ctx)
      }
    } else if (activeCtx) {
      const ctx = activeCtx
      activeCtx = null
      teardownSynthImmediate(ctx)
    }

    emit(false)
  }

  const startBuiltinSynth = (token: number): 'default' => {
    const ctx = makeCtx()
    if (!ctx) {
      // Headless / no WebAudio environment: still honor timed active state cleanly
      emit(true)
      stopTimer = setTimeout(() => {
        if (sessionToken === token) stop()
      }, durationSec * 1000)
      return 'default'
    }

    activeCtx = ctx
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {})
    }

    const startTime = ctx.currentTime + 0.05
    const endTime = startTime + durationSec

    // Master bus: gentle 6s fade-in -> serene flow -> 3s fade-out
    const master = ctx.createGain()
    master.gain.setValueAtTime(0.0008, startTime)
    master.gain.exponentialRampToValueAtTime(0.42, startTime + Math.min(6, durationSec * 0.25))
    master.gain.setValueAtTime(0.42, Math.max(startTime + 0.5, endTime - Math.min(3.2, durationSec * 0.15)))
    master.gain.linearRampToValueAtTime(0.0001, endTime)
    activeMaster = master

    // Warm lowpass tone shaper + soft stereo echo delay
    const toneFilter = ctx.createBiquadFilter()
    toneFilter.type = 'lowpass'
    toneFilter.frequency.setValueAtTime(3400, startTime)
    toneFilter.Q.setValueAtTime(0.7, startTime)

    const delay = ctx.createDelay(1.0)
    delay.delayTime.setValueAtTime(0.375, startTime)
    const delayFeedback = ctx.createGain()
    delayFeedback.gain.setValueAtTime(0.26, startTime)
    const delayWet = ctx.createGain()
    delayWet.gain.setValueAtTime(0.24, startTime)

    toneFilter.connect(master)
    toneFilter.connect(delay)
    delay.connect(delayFeedback)
    delayFeedback.connect(delay)
    delay.connect(delayWet)
    delayWet.connect(master)
    master.connect(ctx.destination)

    // Schedule 16 bars (~1.875s per bar -> 30s total at ~64 BPM, 2 beats/bar feeling)
    const barDuration = 1.875
    const barCount = Math.max(1, Math.ceil(durationSec / barDuration))

    for (let bar = 0; bar < barCount; bar += 1) {
      const barStart = startTime + bar * barDuration
      if (barStart >= endTime - 0.1) break
      const chord = CHORD_PROGRESSION_HZ[bar % CHORD_PROGRESSION_HZ.length]
      const barDur = Math.min(barDuration, endTime - barStart)

      // 1) Warm Rhodes electric piano pad chord
      chord.pad.forEach((freq, idx) => {
        const osc = ctx.createOscillator()
        const gain = ctx.createGain()
        osc.type = idx % 2 === 0 ? 'sine' : 'triangle'
        osc.frequency.setValueAtTime(freq, barStart)
        const peak = idx === 0 ? 0.08 : 0.048
        gain.gain.setValueAtTime(0.0001, barStart)
        gain.gain.linearRampToValueAtTime(peak, barStart + 0.16)
        gain.gain.exponentialRampToValueAtTime(0.001, barStart + barDur + 0.25)
        osc.connect(gain)
        gain.connect(toneFilter)
        osc.start(barStart)
        osc.stop(Math.min(endTime + 0.1, barStart + barDur + 0.3))
      })

      // 2) Soft warm bass pulse
      const bassOsc = ctx.createOscillator()
      const bassGain = ctx.createGain()
      bassOsc.type = 'sine'
      bassOsc.frequency.setValueAtTime(chord.bass, barStart)
      bassGain.gain.setValueAtTime(0.0001, barStart)
      bassGain.gain.linearRampToValueAtTime(0.14, barStart + 0.08)
      bassGain.gain.exponentialRampToValueAtTime(0.001, barStart + barDur * 0.92)
      bassOsc.connect(bassGain)
      bassGain.connect(toneFilter)
      bassOsc.start(barStart)
      bassOsc.stop(Math.min(endTime + 0.1, barStart + barDur))

      // 3) Gentle plucked guitar / wooden harmonic arpeggio (4 notes per bar)
      chord.arp.forEach((freq, step) => {
        const noteTime = barStart + step * (barDuration / 4)
        if (noteTime >= endTime - 0.08) return
        const osc = ctx.createOscillator()
        const gain = ctx.createGain()
        osc.type = 'triangle'
        osc.frequency.setValueAtTime(freq, noteTime)
        gain.gain.setValueAtTime(0.0001, noteTime)
        gain.gain.linearRampToValueAtTime(0.068, noteTime + 0.015)
        gain.gain.exponentialRampToValueAtTime(0.0008, noteTime + 0.85)
        osc.connect(gain)
        gain.connect(toneFilter)
        osc.start(noteTime)
        osc.stop(Math.min(endTime + 0.08, noteTime + 0.9))
      })

      // 4) Delicate wooden clock tick (subtle time-sense pulse)
      for (let beat = 0; beat < 2; beat += 1) {
        const tickTime = barStart + beat * (barDuration / 2)
        if (tickTime >= endTime - 0.05) break
        const osc = ctx.createOscillator()
        const gain = ctx.createGain()
        osc.type = 'sine'
        osc.frequency.setValueAtTime(beat === 0 ? 1850 : 1480, tickTime)
        osc.frequency.exponentialRampToValueAtTime(620, tickTime + 0.028)
        gain.gain.setValueAtTime(0.0001, tickTime)
        gain.gain.linearRampToValueAtTime(beat === 0 ? 0.032 : 0.02, tickTime + 0.003)
        gain.gain.exponentialRampToValueAtTime(0.0001, tickTime + 0.036)
        osc.connect(gain)
        gain.connect(toneFilter)
        osc.start(tickTime)
        osc.stop(tickTime + 0.045)
      }

      // 5) Restrained wind chime shimmer on alternate bars
      if (bar % 2 === 1 && barStart + 0.35 < endTime) {
        const chimeTime = barStart + 0.35
        const osc = ctx.createOscillator()
        const gain = ctx.createGain()
        osc.type = 'sine'
        osc.frequency.setValueAtTime(chord.chime, chimeTime)
        gain.gain.setValueAtTime(0.0001, chimeTime)
        gain.gain.linearRampToValueAtTime(0.032, chimeTime + 0.025)
        gain.gain.exponentialRampToValueAtTime(0.0005, chimeTime + 1.55)
        osc.connect(gain)
        gain.connect(toneFilter)
        osc.start(chimeTime)
        osc.stop(Math.min(endTime + 0.08, chimeTime + 1.65))
      }
    }

    emit(true)
    stopTimer = setTimeout(() => {
      if (sessionToken === token) stop()
    }, durationSec * 1000 + 80)

    return 'default'
  }

  const start = async (config?: NotebookAlarmSoundConfig): Promise<'default' | 'custom'> => {
    stop()
    const token = sessionToken

    if (config?.mode === 'custom' && config.customUrl) {
      try {
        const audio = makeAudio(config.customUrl)
        audio.volume = 0.05
        activeCustomAudio = audio
        await audio.play()
        if (sessionToken !== token) {
          try { audio.pause() } catch { /* ignore */ }
          return 'custom'
        }
        emit(true)
        // Smooth 5-second fade-in up to 0.78
        const fadeStart = Date.now()
        customFadeTimer = setInterval(() => {
          if (sessionToken !== token || !activeCustomAudio) {
            clearTimers()
            return
          }
          const elapsed = (Date.now() - fadeStart) / 1000
          const targetVol = Math.min(0.78, 0.05 + (elapsed / 5) * 0.73)
          try { activeCustomAudio.volume = targetVol } catch { /* ignore */ }
          if (elapsed >= 5 && customFadeTimer !== null) {
            clearInterval(customFadeTimer)
            customFadeTimer = null
          }
        }, 120)
        stopTimer = setTimeout(() => {
          if (sessionToken === token) stop()
        }, durationSec * 1000)
        return 'custom'
      } catch {
        // Silent automatic fallback to built-in 30s progressive sound when custom audio is missing or fails
        if (activeCustomAudio) {
          try { activeCustomAudio.pause() } catch { /* ignore */ }
          activeCustomAudio = null
        }
        if (sessionToken !== token) return 'default'
        return startBuiltinSynth(token)
      }
    }

    return startBuiltinSynth(token)
  }

  const dispose = () => {
    stop()
  }

  return {
    start,
    stop,
    isPlaying: () => playing,
    dispose
  }
}
