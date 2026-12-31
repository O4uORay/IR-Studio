import { createPlaybackClock } from './playbackClock.ts'
import { useSyncExternalStore, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import type { Asset } from '../../types.ts'
import { toRawMediaUrl, toVideoPlaybackUrl } from '../colorAndMedia.ts'
import { releaseMediaElement } from '../releaseMediaElement.ts'
import { surfaceAwake } from '../surfaceActivity.ts'
import { clamp } from './config.ts'

export const playable = (a:Asset) => a.kind==='video'||a.kind==='audio'

type SeekEvent = PointerEvent<HTMLDivElement>
type Seek = (ratio: number) => void

// A drag belongs to a single pointer, track and physical progress bar.
// The decoder for a newly requested item appears after React commits.
export function createWallProgress() {
  let drag: { id: number; path: string; bar: HTMLDivElement } | undefined
  function cancel() {
    const capture = drag
    drag = undefined
    if (capture?.bar.hasPointerCapture(capture.id)) capture.bar.releasePointerCapture(capture.id)
  }
  function bind(path: string, playing: string | null, seek: Seek, startAt: Seek) {
    const owns = (e: SeekEvent) => drag?.id === e.pointerId && drag.bar === e.currentTarget && drag.path === path
    function update(e: SeekEvent) {
      if (!owns(e)) return
      const rect = e.currentTarget.getBoundingClientRect()
      if (rect.width <= 0) return
      const ratio = clamp((e.clientX - rect.left) / rect.width, 0, 1)
      if (path === playing) seek(ratio)
      else startAt(ratio)
    }
    const end = (e: SeekEvent) => { if (owns(e)) cancel() }
    return {
      onPointerDown(e: SeekEvent) {
        e.stopPropagation()
        if (drag || e.button !== 0 || !e.isPrimary) return
        drag = { id: e.pointerId, path, bar: e.currentTarget }
        try { e.currentTarget.setPointerCapture(e.pointerId) }
        catch { update(e); cancel(); return }
        update(e)
      },
      onPointerMove: update, onPointerUp: end, onPointerCancel: end, onLostPointerCapture: end
    }
  }
  return { bind, cancel, active: () => !!drag, reconcile(path: string | null) { if (drag && drag.path !== path) cancel() } }
}

const backgrounded = () => !surfaceAwake() || document.hidden || document.documentElement.hasAttribute('data-ir-background')
export function hideWallMedia(media: HTMLMediaElement | null, paused: () => void) {
  if (media?.tagName === 'VIDEO') {
    media.pause()
    paused()
  }
}

// Only the active item owns a decoder. A video can move from a recycled slot
// to the spotlight or a parking host without creating a second player.
export function useWallPlayer(assets:Asset[], spotlightPath: string | null){
  const [playingPath,setPath]=useState<string|null>(null)
  const [isPlaying,setIsPlaying]=useState(false)
  const [clock]=useState(createPlaybackClock)
  const setTime=clock.set
  const [duration,setDuration]=useState(0)
  const [loopMode,setLoopMode]=useState(false)
  const [muted,setMuted]=useState(false)
  const playingAsset=useMemo(()=>playingPath?assets.find(a=>a.path===playingPath&&playable(a)):undefined,[assets,playingPath])
  const url=playingAsset?.kind==='video'?toVideoPlaybackUrl(playingAsset.thumbUrl):toRawMediaUrl(playingAsset?.thumbUrl)
  const media=useRef<HTMLMediaElement|null>(null)
  const parking=useRef<HTMLDivElement>(null)
  const inline=useRef<HTMLDivElement>(null)
  const spotlight=useRef<HTMLDivElement>(null)
  const [progress] = useState(createWallProgress)
  useLayoutEffect(() => progress.cancel, [progress, spotlightPath])
  useLayoutEffect(() => progress.reconcile(playingPath), [progress, playingPath])
  useLayoutEffect(() => {
    const hide = () => {
      if (!backgrounded()) return
      progress.cancel()
      hideWallMedia(media.current, () => setIsPlaying(false))
    }
    window.addEventListener('blur', progress.cancel)
    window.addEventListener('ir-visibility', hide)
    document.addEventListener('visibilitychange', hide)
    return () => {
      window.removeEventListener('blur', progress.cancel)
      window.removeEventListener('ir-visibility', hide)
      document.removeEventListener('visibilitychange', hide)
    }
  }, [progress])
  const seek=useRef<number|undefined>(undefined)

  function stopAndCloseDock(){
    media.current?.pause()
    setPath(null);setIsPlaying(false);setTime(0);setDuration(0)
    seek.current=undefined;progress.cancel()
  }
  const seekToRatio=(ratio:number)=>{
    const el=media.current
    if(el && Number.isFinite(el.duration)&&el.duration>0){
      el.currentTime=clamp(ratio,0,1)*el.duration
      setTime(el.currentTime)
      seek.current=undefined
    }else seek.current=ratio
  }
  const progressHandlers = (asset: Asset) =>
    progress.bind(asset.path, playingPath, seekToRatio, ratio => togglePlayAsset(asset, ratio))
  function togglePlayAsset(asset:Asset,ratio?:number){
    if(!playable(asset) || backgrounded())return
    if(asset.path===playingPath){
      if(ratio!==undefined){seekToRatio(ratio);setIsPlaying(true)}
      else setIsPlaying(v=>!v)
    }else{
      media.current?.pause()
      seek.current=ratio
      setTime(0);setDuration(0);setMuted(false);setPath(asset.path);setIsPlaying(true)
    }
  }
  useLayoutEffect(()=>{
    if(!playingAsset||!url){
      if(playingPath)stopAndCloseDock()
      return
    }
    const el=document.createElement(playingAsset.kind==='audio'?'audio':'video')
    if(el instanceof HTMLVideoElement){el.playsInline=true;el.poster=playingAsset.thumbUrl??''}
    el.crossOrigin='anonymous'
    el.draggable=false
    el.onloadedmetadata=()=>{
      setDuration(el.duration||0)
      if(seek.current!==undefined)seekToRatio(seek.current)
    }
    el.ontimeupdate=()=>{if(!progress.active())setTime(el.currentTime)}
    el.onended=()=>{if(!el.loop)setIsPlaying(false)}
    el.onerror=()=>setIsPlaying(false)
    media.current=el
    el.src=url
    return ()=>{
      media.current=null
      el.ontimeupdate=el.onended=el.onloadedmetadata=el.onerror=null
      releaseMediaElement(el)
      el.remove()
    }
  },[playingPath,playingAsset?.id,playingAsset?.kind,url])

  useLayoutEffect(()=>{
    const el=media.current
    if(!el)return
    const slot=el instanceof HTMLVideoElement ? spotlight.current??inline.current??parking.current : parking.current
    if(slot && el.parentNode!==slot){
      const moving = !!el.parentNode
      if(el.isConnected && 'moveBefore' in slot && typeof slot.moveBefore==='function')slot.moveBefore(el,null)
      else slot.appendChild(el)
      if(moving && isPlaying && el.paused && !backgrounded())void el.play().catch(()=>{})
    }
  })
  useLayoutEffect(()=>{
    const el=media.current
    if(!el)return
    el.muted=muted;el.loop=loopMode
    let alive=true
    if(isPlaying && el instanceof HTMLVideoElement && backgrounded()) {
      hideWallMedia(el, () => setIsPlaying(false))
      return
    }
    if(isPlaying)void el.play().catch(()=>{if(alive&&el.paused)setIsPlaying(false)})
    else el.pause()
    return ()=>{alive=false}
  },[url,playingPath,playingAsset?.id,isPlaying,muted,loopMode])
  return {playingAsset,playingPath,isPlaying,setIsPlaying,loopMode,setLoopMode,muted,setMuted,clock,duration,
    inline,parking,spotlight,progressHandlers,
    stopAndCloseDock,togglePlayAsset}
}

export type WallPlayer=ReturnType<typeof useWallPlayer>
const silent={subscribe:()=>()=>{},get:()=>0}

export function useWallTime(player?:WallPlayer) {
  const clock=player?.clock??silent
  const currentTime=useSyncExternalStore(clock.subscribe,clock.get,clock.get)
  const duration=player?.duration??0
  return {currentTime,duration,playProgress:duration>0?clamp(currentTime/duration,0,1):0}
}
