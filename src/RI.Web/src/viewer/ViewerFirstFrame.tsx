import { useLayoutEffect, useRef, type RefObject } from 'react'
import { Image as ImageIcon } from 'lucide-react'
import { invoke } from '../bridge'
import { cachedViewerThumb, createImagePromotion } from './imageMotion.ts'

type Props = {
  image?: RefObject<HTMLImageElement|null>
  original?: string
  thumbnail?: string
  token?: string
}

export function ViewerFirstFrame({image,original,thumbnail,token}:Props) {
  const veil = useRef<HTMLDivElement>(null)
  useLayoutEffect(()=>{
    const layer=veil.current
    const node=image?.current
    if (!layer || !node || !original) return
    const slot=layer.parentElement!
    slot.dataset.imageState='placeholder'
    const preview=cachedViewerThumb(original,thumbnail)
    const mini=preview ? new Image() : null
    const promotion=createImagePromotion((source,first)=>{
      if(image?.current!==node || !node.isConnected) return
      if(source==='original' || node.getAttribute('src')!==original) {
        layer.hidden=true
        mini?.removeAttribute('src')
      } else if(mini) {
        mini.style.cssText='display:block;width:100%;height:100%;object-fit:contain;background:#171920'
        mini.draggable=false
        layer.querySelector('[data-preview-layer]')?.replaceChildren(mini)
      }
      slot.dataset.imageState=source
      if(first&&token)void invoke('viewerImageDecoded',{token,source}).catch(()=>{})
    })
    const loaded=()=>{
      if(!node?.naturalWidth)return
      const source=node.getAttribute('src')
      if(source!==original){
        layer.hidden=true
        promotion.decoded('thumbnail')
        return
      }
      void node.decode().then(()=>{
        if(node.getAttribute('src')===source)promotion.decoded(source===original?'original':'thumbnail')
      },()=>{
        // Some supported animated files fire load but reject decode().
        if(node.getAttribute('src')===source&&node.complete&&node.naturalWidth)promotion.decoded(source===original?'original':'thumbnail')
      })
    }
    node.addEventListener('load',loaded)
    if(node.complete)loaded()
    if(mini && preview){
      mini.decoding='async'
      mini.src=preview
      void mini.decode().then(()=>promotion.decoded('thumbnail'),()=>{})
    }
    return ()=>{
      promotion.retire()
      node.removeEventListener('load',loaded)
      mini?.removeAttribute('src')
    }
  },[image,original,thumbnail,token])
  return <div ref={veil} aria-hidden="true" data-viewer-placeholder=""
    style={{position:'absolute',inset:0,pointerEvents:'none',background:'#171920',color:'#9ca7bf'}}>
    <ImageIcon size={36} strokeWidth={1.4} style={{position:'absolute',left:'50%',top:'50%',transform:'translate(-50%,-50%)'}}/>
    <span data-preview-layer="" style={{position:'absolute',inset:0}}/>
  </div>
}
