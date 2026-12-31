import { useLayoutEffect, useRef, useState } from 'react'
import { FileImage } from 'lucide-react'
import { useCardSource } from '../AdaptiveCardImage'
import { loadViewportThumbnail, isHdPreviewUrl } from '../../../utils/viewportThumbnails'
import { loadQueuedImage } from '../../../utils/cardImageLoading'
import { rememberRenderedCardThumb } from '../../../utils/inspectorInstant'
import { createWallFrames, type WallFrames, type WallFrame } from './wallFrames'

// One low-priority lane for the host's small previews, never originals.
// The bank caps running requests at eight; active HD uses the gallery queue.
export function createWallPreviewBank(){
  return createWallFrames((src,done)=>{
    const image=new Image()
    image.fetchPriority='low'
    const stop=loadQueuedImage(image,src,ok=>done(ok?{image,src}:null),undefined,true)
    return Object.assign(stop,{promote:()=>{image.fetchPriority='high'}})
  })
}

type Props = Parameters<typeof useCardSource>[0] & {bank:WallFrames; roaming:boolean}

// React owns the mount. A decoded image belongs to exactly one mount or
// the wall's bounded return cache. Never recycle a still across asset URLs.
export function WallStill({bank,roaming,...props}:Props) {
  const {src,identityKey,markReady}=useCardSource(props)
  return <StillSurface key={identityKey} bank={bank} source={src} roaming={roaming} original={props.baseUrl}
    onReady={markReady} alt={props.asset.name}/>
}

function StillSurface({bank,source:requested,roaming,original,onReady,alt}:{
  bank:WallFrames; roaming:boolean; source:string; original:string; onReady?:()=>void; alt:string
}){
  // While moving, finish the in-flight first decode. Defer resolution
  // changes until the camera rests instead of restarting a cold slot.
  const prior=useRef(roaming && /[?&]thumb=420(?:&|$)/.test(original)?original:requested)
  const source=roaming?prior.current:requested
  useLayoutEffect(()=>{prior.current=source},[source])
  const mount=useRef<HTMLSpanElement>(null)
  const shown=useRef<WallFrame|null>(null)
  const [failed,setFailed]=useState(false)
  const ready=useRef(onReady)
  useLayoutEffect(()=>{ready.current=onReady})
  useLayoutEffect(()=>{
    const el=mount.current!
    return ()=>{
      const frame=shown.current
      el.replaceChildren()
      shown.current=null
      if(frame)bank.release(original,frame)
    }
  },[bank,original])

  useLayoutEffect(()=>{
    const el=mount.current!
    // The unmount cleanup returns the image before the request cleanup
    // runs. Track ownership on this request, not via the cleared mount ref.
    let live=true
    let delivered=false
    let stop:ReturnType<typeof loadViewportThumbnail>|undefined
    const reveal=(frame:WallFrame)=>{
      if(!live)return
      const img=frame.image
      img.draggable=false
      img.alt=alt
      img.dataset.thumbReady='1'
      if(isHdPreviewUrl(frame.src))img.dataset.thumbHd='1'
      if(shown.current)img.dataset.thumbUpgrade='1'
      el.replaceChildren(img)
      shown.current=frame
      setFailed(false)
    }
    const load=()=>{
      if(!live)return
      if(shown.current?.src===source){ready.current?.();return}
      const image=new Image()
      stop=loadViewportThumbnail(image,source,url=>{
        if(!live)return
        delivered=true
        reveal({image,src:source})
        rememberRenderedCardThumb(source,url)
        ready.current?.()
      },true,()=>{
        if(live&&!shown.current)setFailed(true)
      },'visible')
    }
    let detach:(()=>void)|undefined
    if(shown.current)load()
    else detach=bank.borrow(original,frame=>{if(frame)reveal(frame);load()})
    return ()=>{live=false;detach?.();stop?.(delivered)}
  },[bank,source,original,alt])

  return <>
    <span ref={mount} className="ir-pw-still" data-failed={failed}/>
    {failed && <FileImage size={26}/>}
  </>
}
