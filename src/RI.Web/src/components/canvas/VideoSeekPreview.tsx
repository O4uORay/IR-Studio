import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { formatDuration, toVideoHoverUrl } from '../../utils/colorAndMedia'
import {
  computePreviewFrameSize,
  createSeekPreemptQueue,
  previewLeft,
  previewTimestamp,
  seekVideoFast,
  sessionSeekFrameCache
} from '../../utils/videoSeekPreview'
import './video-seek-preview.css'

const SEEK_WATCHDOG_MS = 1800

export function VideoSeekPreview({
  src,
  ratio,
  duration,
  ready = true
}: {
  src: string
  ratio: number | null
  duration: number
  ready?: boolean
}) {
  // Prefer lightweight dense-keyframe (GOP=1s) audio-less hover stream for scrubbing preview frames
  const previewSrc = useMemo(() => toVideoHoverUrl(src) ?? src, [src])
  const stamp = ratio === null || !Number.isFinite(duration) || duration <= 0 ? null : previewTimestamp(ratio, duration)
  const preview = useRef<HTMLSpanElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const desired = useRef<number | null>(null)
  const activeTarget = useRef<number | null>(null)
  const [shown, setShown] = useState<{ stamp: number; frame: ImageData }>()
  const frame = shown?.frame
  const railWidth = useRef(0)
  const [decoderFailed, setDecoderFailed] = useState(false)
  const requestSeekRef = useRef<(time: number) => void>(() => {})
  const enabled = stamp !== null
  const [started, setStarted] = useState(false)

  useEffect(() => {
    setDecoderFailed(false)
    setShown(undefined)
    setStarted(false)
  }, [previewSrc])

  useEffect(() => {
    if (ready && enabled) setStarted(true)
  }, [ready, enabled])

  useEffect(() => {
    if (!ready || !started) return
    const video = document.createElement('video')
    const scratch = document.createElement('canvas')
    const ctx = scratch.getContext('2d', { willReadFrequently: true })
    if (!ctx) return

    let frameTimer: number | undefined
    let failed = false
    let disposed = false

    const clearFrameTimer = () => {
      if (frameTimer !== undefined) {
        window.clearTimeout(frameTimer)
        frameTimer = undefined
      }
    }

    const releaseVideo = () => {
      try { video.pause() } catch { /* ignore */ }
      video.removeAttribute('src')
      try { video.load() } catch { /* ignore */ }
    }

    const cacheKey = (time: number) => `${previewSrc}#${time}`

    const fail = () => {
      if (failed || disposed) return
      failed = true
      clearFrameTimer()
      activeTarget.current = null
      queue.reset()
      setDecoderFailed(true)
      releaseVideo()
    }

    const captureCurrentFrame = (targetTime: number) => {
      if (failed || disposed || !video.videoWidth || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return
      const { width: w, height: h } = computePreviewFrameSize(video.videoWidth, video.videoHeight)
      scratch.width = w
      scratch.height = h
      try {
        ctx.drawImage(video, 0, 0, w, h)
        const image = ctx.getImageData(0, 0, w, h)
        sessionSeekFrameCache.set(cacheKey(targetTime), image)
        if (desired.current === targetTime) {
          setShown({ stamp: targetTime, frame: image })
        }
      } catch {
        fail()
      }
    }

    const queue = createSeekPreemptQueue({
      tolerance: 0.01,
      onSeek: (targetTime: number) => {
        if (failed || disposed || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
          queue.reset()
          return
        }
        const cached = sessionSeekFrameCache.get(cacheKey(targetTime))
        if (cached) {
          if (desired.current === targetTime) setShown({ stamp: targetTime, frame: cached })
          queue.notifySettled(targetTime)
          return
        }
        activeTarget.current = targetTime
        clearFrameTimer()
        if (Math.abs(video.currentTime - targetTime) < 0.015 && !video.seeking) {
          captureCurrentFrame(targetTime)
          activeTarget.current = null
          queue.notifySettled(targetTime)
          return
        }
        frameTimer = window.setTimeout(() => {
          frameTimer = undefined
          if (failed || disposed) return
          // Recover from a stalled single seek without permanently deadlocking the preempt queue
          activeTarget.current = null
          if (!queue.notifySettled(video.currentTime) && video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
            fail()
          }
        }, SEEK_WATCHDOG_MS)
        seekVideoFast(video, targetTime)
      }
    })

    const requestIfReady = (targetTime: number) => {
      if (failed || disposed) return
      if (sessionSeekFrameCache.has(cacheKey(targetTime))) return
      if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return
      queue.request(targetTime)
    }

    const handleLoadedData = () => {
      const target = desired.current
      if (target !== null) requestIfReady(target)
    }

    const handleSeeked = () => {
      clearFrameTimer()
      const target = activeTarget.current
      activeTarget.current = null
      if (target !== null) captureCurrentFrame(target)
      queue.notifySettled(target ?? video.currentTime)
    }

    const handleStalled = () => {
      if (activeTarget.current !== null && video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA && frameTimer === undefined) {
        frameTimer = window.setTimeout(fail, 2200)
      }
    }

    requestSeekRef.current = requestIfReady
    video.crossOrigin = 'anonymous'
    video.muted = true
    video.defaultMuted = true
    video.playsInline = true
    video.hidden = true
    video.preload = 'metadata'
    video.addEventListener('loadeddata', handleLoadedData)
    video.addEventListener('seeked', handleSeeked)
    video.addEventListener('error', fail)
    video.addEventListener('stalled', handleStalled)
    document.body.append(video)
    video.src = previewSrc

    return () => {
      disposed = true
      clearFrameTimer()
      queue.reset()
      activeTarget.current = null
      requestSeekRef.current = () => {}
      video.removeEventListener('loadeddata', handleLoadedData)
      video.removeEventListener('seeked', handleSeeked)
      video.removeEventListener('error', fail)
      video.removeEventListener('stalled', handleStalled)
      releaseVideo()
      video.remove()
    }
  }, [previewSrc, started, ready])

  useLayoutEffect(() => {
    desired.current = stamp
    if (stamp === null) return
    const cached = sessionSeekFrameCache.get(`${previewSrc}#${stamp}`)
    if (cached) {
      setShown({ stamp, frame: cached })
      return
    }
    requestSeekRef.current(stamp)
  }, [stamp, previewSrc])

  useLayoutEffect(() => {
    if (canvas.current && frame) canvas.current.getContext('2d')?.putImageData(frame, 0, 0)
  }, [frame, enabled])

  const hasFrame = Boolean(frame && !decoderFailed)
  const width = hasFrame && frame ? frame.width : 64
  const position = useRef({ ratio, width })
  position.current = { ratio, width }
  useLayoutEffect(() => {
    const element = preview.current
    const rail = element?.parentElement
    if (!element || !rail) return
    const reposition = () => {
      railWidth.current = rail.clientWidth
      const current = position.current
      element.style.left = `${previewLeft(current.ratio ?? 0, current.width, railWidth.current)}px`
    }
    reposition()
    const observer = new ResizeObserver(reposition)
    observer.observe(rail)
    return () => observer.disconnect()
  }, [enabled])
  useLayoutEffect(() => {
    if (preview.current && ratio !== null) {
      preview.current.style.left = `${previewLeft(ratio, width, railWidth.current)}px`
    }
  }, [ratio, width])

  if (stamp === null) return null
  return (
    <span
      ref={preview}
      aria-hidden="true"
      data-seek-preview="true"
      className={`cs-video-seek-preview ${hasFrame ? 'has-frame' : 'time-only'}`}
      style={{ width: `min(${width}px, 100%)` }}
    >
      {hasFrame && frame && <canvas ref={canvas} width={frame.width} height={frame.height} />}
      <span className="cs-video-seek-time">
        {formatDuration(hasFrame ? shown?.stamp ?? stamp : stamp)}
      </span>
    </span>
  )
}
