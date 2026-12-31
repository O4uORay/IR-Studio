// A placeholder can only request an already cached thumbnail of this exact
// library source. Keep the current revision and use the host's existing ACL.
export function cachedViewerThumb(original?: string, thumbnail?: string) {
  if (!thumbnail || !original || original === thumbnail) return
  try {
    const source = new URL(original)
    const thumb = new URL(thumbnail)
    if (source.origin !== 'https://ir-media.local' || source.pathname !== '/asset' ||
        thumb.origin !== source.origin || thumb.pathname !== source.pathname ||
        !source.searchParams.get('path') || source.searchParams.get('path') !== thumb.searchParams.get('path') ||
        source.searchParams.get('v') !== thumb.searchParams.get('v') ||
        !thumb.searchParams.has('thumb')) return
    // The cached-only route falls back to 420 on the host. No new decode
    // job is created for a file that was never previewed.
    const preview = new URL(source.origin + source.pathname)
    for (const name of ['path','v']) {
      const value = source.searchParams.get(name)
      if (value) preview.searchParams.set(name,value)
    }
    preview.searchParams.set('thumb','800')
    preview.searchParams.set('cached','1')
    return preview.href
  } catch { return }
}

export type ViewerPose = { scale: number; x: number; y: number }
export const fitViewer = Object.freeze({ scale: 1, x: 0, y: 0 })
type Frame = { width: number; height: number; left: number; top: number }
export type WheelStep = { x: number; y: number; delta: number }

export function wheelPose(view: ViewerPose, step: WheelStep, frame: Frame): ViewerPose {
  if (!Number.isFinite(step.delta) || !step.delta || frame.width<=0 || frame.height<=0) return view
  const power = Math.max(.35, Math.min(2, Math.abs(step.delta)/120))
  const scale = Math.min(8, Math.max(.1, +(view.scale * Math.pow(1.16,-Math.sign(step.delta)*power)).toFixed(3)))
  if (scale === view.scale) return view
  if (Math.abs(scale-1)<.02) return { scale,x:0,y:0 }
  const ratio = scale/view.scale
  const offset = (point:number, pan:number, size:number) => {
    const next = point - (point-pan)*ratio
    return Math.max(-size*scale,Math.min(size*scale,next))
  }
  return {
    scale,
    x: offset(step.x-frame.left-frame.width/2,view.x,frame.width),
    y: offset(step.y-frame.top-frame.height/2,view.y,frame.height),
  }
}

// Only a live session may promote its decoded frame. The thumbnail can
// arrive after the full image and must never replace it in that case.
export function createImagePromotion(commit: (kind: 'thumbnail'|'original', first:boolean)=>void) {
  let phase: 'empty'|'thumbnail'|'original'|'retired' = 'empty'
  return {
    decoded(kind: 'thumbnail'|'original') {
      if (phase==='retired' || phase==='original' || phase===kind) return
      const first = phase==='empty'
      phase=kind
      commit(kind,first)
    },
    retire(){ phase='retired' },
  }
}
