import { tr as ui } from '../../../utils/uiLanguage.ts'
import {traceShape} from '../../../creative/shapeMask.ts'
import {tracePath} from '../../../utils/penPath'
import {canvasFont, ensureFont} from '../../../utils/fontRender'
import { ImageGpuEngine } from '../../../utils/imageGpuEngine'
import type { LutRegistry } from '../../../utils/imageCpuPipeline'
import { drawTextLayerToContext, measureTextLayer, createTextLayer } from '../../../utils/creativeLayers'
import { clipBase } from '../../../utils/artTree'
import { getActiveSubtitles } from '../../../utils/srtSubtitles'
import { evaluate } from './automation'
import { clamp, type Clip, type Media, type Sequence } from './types'
import {exactIndex,type Sample} from './previewPlanner'
import type {PreviewCache} from './PreviewCache'
import { MediaPool } from './media'
import type {AnyEffectNode} from '../../../utils/imageEffects'
import {applyMatte,prepareMatte,matteSource} from '../../../utils/personMatte'
import {effectMatrix} from './geometry'
import { validateProject } from './project'

type Drawable=HTMLImageElement|HTMLVideoElement|VideoFrame
type Layer={c:Clip;t:number;source?:Drawable;prev?:Layer;clip:boolean}
const surface=()=>document.createElement('canvas')
function context(can:HTMLCanvasElement,w:number,h:number){
  if(can.width!==w||can.height!==h){can.width=w;can.height=h}
  const ctx=can.getContext('2d')!
  ctx.clearRect(0,0,w,h)
  return ctx
}
const textLayer=(c:Clip)=>({...createTextLayer(),text:c.text,x:.5,y:.5,opacity:100,rotation:0,scale:1})
export function bounds(c:Clip,s:Sequence,ctx:CanvasRenderingContext2D){
  if(c.kind==='text'){
    // Overlay measurements share the program canvas. Never leak the title's
    // font, alignment or tracking into later subtitle frames.
    ctx.save()
    try{
      const box=measureTextLayer(ctx,textLayer(c),s.width)
      return {w:box.boxW,h:box.boxH}
    }finally{ctx.restore()}
  }
  return {w:c.width,h:c.height}
}
export function transform(c:Clip,w:number,h:number){
  return new DOMMatrix().translate(c.x,c.y).rotate(c.rotation).scale(c.scaleX/100,c.scaleY/100)
    .translate(-w*c.anchorX/100,-h*c.anchorY/100)
}
function captions(ctx:CanvasRenderingContext2D,s:Sequence,time:number){
  if(!s.subVisible)return
  const active=getActiveSubtitles(s.subtitles,time)
  if(!active.length)return
  const style=s.subStyle
  const lines=active.map(c=>c.text).join('\n').split('\n')
  const f=style.fontSize*ctx.canvas.height/720,lh=f*1.32
  const cx=ctx.canvas.width/2,by=ctx.canvas.height*(1-style.bottomMarginPct/100)-lh*lines.length
  ctx.save()
  ctx.font=canvasFont(style,f)
  ctx.letterSpacing='0px'
  ctx.lineJoin='round';ctx.textAlign='center';ctx.textBaseline='middle'
  const max=ctx.canvas.width*.94
  if(style.bgEnabled){
    const w=Math.min(max,Math.max(...lines.map(l=>ctx.measureText(l).width)))
    ctx.fillStyle=style.bgColor;ctx.beginPath()
    ctx.roundRect(cx-w/2-f*.45,by-f*.15,w+f*.9,lh*lines.length+f*.3,f*.15);ctx.fill()
  }
  ctx.fillStyle=style.color;ctx.strokeStyle=style.outlineColor;ctx.lineWidth=style.outlineWidth*ctx.canvas.height/360
  lines.forEach((l,i)=>{
    const y=by+(i+.5)*lh
    if(style.outlineWidth>0)ctx.strokeText(l,cx,y,max)
    ctx.fillText(l,cx,y,max)
  })
  ctx.restore()
}
export class Compositor{
  readonly pool:MediaPool
  private readonly base=surface()
  private readonly graded=surface()
  private readonly intermediate=surface()
  private readonly maskPlane=surface()
  private readonly mask=surface()
  private readonly scratch=surface()
  private gpu?:ImageGpuEngine
  private generation=0
  constructor(private exact=false,private transparent=false,passive=false){this.pool=new MediaPool(passive)}
  dispose(){
    this.generation++;this.pool.dispose();this.gpu?.dispose()
    for(const can of [this.base,this.graded,this.mask,this.scratch,this.intermediate,this.maskPlane])can.width=can.height=0
  }
  // Flatten adjacent matrix operations once. A Prism operation is an order barrier:
  // changing its position in the chain changes which pixels it receives.
  private process(c:Clip,s:Sequence,luts:LutRegistry){
    let src=this.base
    const next=()=>src===this.graded?this.intermediate:this.graded
    const w=src.width,h=src.height
    let matrix:DOMMatrix|undefined,alpha=1
    let group:AnyEffectNode[]=[]
    const flushTransform=()=>{
      if(!matrix)return
      const output=next(),ctx=context(output,w,h)
      ctx.save()
      ctx.imageSmoothingQuality='high';ctx.globalAlpha=clamp(alpha,0,1)
      ctx.scale(w/s.width,h/s.height)
      ctx.transform(matrix.a,matrix.b,matrix.c,matrix.d,matrix.e,matrix.f)
      ctx.drawImage(src,0,0,s.width,s.height)
      ctx.restore()
      src=output;matrix=undefined;alpha=1
    }
    const flushPrism=()=>{
      if(!group.length)return
      this.gpu??=new ImageGpuEngine()
      const output=next()
      this.gpu.render(src,output,group,luts)
      src=output;group=[]
    }
    for(const n of c.effects){
      if(!n.enabled||n.strength<=0)continue
      if(n.type==='transform'){
        flushPrism()
        matrix=effectMatrix(n,s).multiply(matrix??new DOMMatrix())
        alpha*=1+(n.params.opacity/100-1)*n.strength/100
      }else{
        if(n.type==='lut'&&n.params.lutId&&!luts.has(n.params.lutId))throw Error(ui("缺少 LUT · ")+n.params.lutName)
        flushTransform();group.push(n)
      }
    }
    flushTransform();flushPrism()
    return src
  }
  private applyMask(src:HTMLCanvasElement,c:Clip,s:Sequence){
    const m=c.mask
    if(!m?.enabled)return
    const w=src.width,h=src.height
    const g=context(this.maskPlane,w,h)
    g.save();g.scale(w/s.width,h/s.height)
    if(c.kind==='adjustment')g.translate(s.width/2,s.height/2)
    else{
      const box=bounds(c,s,g),mat=transform(c,box.w,box.h)
      g.transform(mat.a,mat.b,mat.c,mat.d,mat.e,mat.f)
      g.translate(box.w/2,box.h/2)
    }
    g.translate(m.x,m.y);g.rotate(m.rotation*Math.PI/180)
    const rx=Math.max(0,m.width/2),ry=Math.max(0,m.height/2)
    if(m.feather>0)g.filter='blur('+Math.min(512,m.feather*w/s.width/2)+'px)'
    g.beginPath()
    if(m.kind==='path'&&m.path){g.save();g.translate(-rx,-ry);tracePath(g,m.path,2*rx,2*ry);g.restore()}
    else if(m.kind!=='path')traceShape(g,m.kind,rx,ry,m.radius)
    g.fillStyle='#fff';g.fill('evenodd');g.restore()
    if(m.invert){
      g.save();g.globalCompositeOperation='source-out';g.fillStyle='#fff';g.fillRect(0,0,w,h);g.restore()
    }
    const ctx=src.getContext('2d')!
    ctx.save();ctx.globalCompositeOperation='destination-in'
    ctx.globalAlpha=clamp(m.opacity/100,0,1);ctx.drawImage(this.maskPlane,0,0);ctx.restore()
  }
  private draw(dst:CanvasRenderingContext2D,s:Sequence,l:Layer,luts:LutRegistry,shift:number,weight:number,keepMask:boolean,clipMask:boolean){
    const {c,t,source}=l
    const {width:w,height:h}=dst.canvas
    const ctx=context(this.base,w,h)
    const up=c.fadeIn>0?clamp(t/c.fadeIn,0,1):1
    const down=c.fadeOut>0?clamp((c.duration-t)/c.fadeOut,0,1):1
    const amount=Math.min(l.prev?1:up,down)
    const opacity=clamp(c.opacity/100*weight,0,1)
    ctx.save()
    if(c.kind==='adjustment'){
      ctx.drawImage(dst.canvas,0,0)
    }else{
      ctx.scale(w/s.width,h/s.height)
      const box=bounds(c,s,ctx)
      const matrix=transform(c,box.w,box.h)
      ctx.transform(matrix.a,matrix.b,matrix.c,matrix.d,matrix.e,matrix.f)
      if(source){
        ctx.drawImage(matteSource(c.cutout,source),0,0,box.w,box.h)
        if(c.kind==='image')applyMatte(ctx,c.cutout,0,0,box.w,box.h)
      }
      else if(c.kind==='text'){
        ctx.translate((box.w-s.width)/2,(box.h-s.height)/2)
        drawTextLayerToContext(ctx,textLayer(c),s.width,s.height)
      }else{
        ctx.beginPath()
        if(c.kind==='ellipse')ctx.ellipse(box.w/2,box.h/2,Math.max(0,box.w/2),Math.max(0,box.h/2),0,0,Math.PI*2)
        else ctx.roundRect(0,0,box.w,box.h,Math.max(0,c.radius))
        ctx.fillStyle=c.color;ctx.fill()
        if(c.strokeWidth){ctx.lineWidth=c.strokeWidth;ctx.strokeStyle=c.strokeColor;ctx.stroke()}
      }
    }
    ctx.restore()
    if(c.kind!=='adjustment')this.applyMask(this.base,c,s)
    let src=c.effects.length?this.process(c,s,luts):this.base
    if(c.kind==='adjustment')this.applyMask(src,c,s)
    const shade=c.transition==='black'||c.transition==='white'
    if(keepMask){const m=context(this.mask,w,h);m.globalAlpha=opacity*amount;m.drawImage(src,shift*w,0)}
    if(clipMask){
      const cut=context(this.scratch,w,h);cut.drawImage(src,0,0)
      cut.globalCompositeOperation='destination-in';cut.drawImage(this.mask,-shift*w,0)
      cut.globalCompositeOperation='source-over';src=this.scratch
    }
    dst.save()
    dst.globalCompositeOperation=c.blendMode
    dst.globalAlpha=opacity*(shade?1:amount)
    dst.drawImage(src,shift*w,0)
    if(shade&&amount<1){
      dst.globalAlpha=(1-amount)*opacity
      dst.fillStyle=c.transition==='black'?'#000':'#fff'
      dst.fillRect(0,0,w,h)
    }
    dst.restore()
  }
  async render(canvas:HTMLCanvasElement,s:Sequence,media:Media[],time:number,luts:LutRegistry,scale=1,playing=false,rate=1,audible=true,cache?:PreviewCache){
    const gen=++this.generation
    const end=s.clips.reduce((v,c)=>Math.max(v,c.start+c.duration),0)
    // Permit inspecting the last frame when parked exactly on the last out point.
    if(!this.exact&&Math.abs(end-time)<1e-6&&(!playing||rate<0))time=Math.max(0,time-1/s.fps)
    this.pool.begin(playing,rate,audible)
    if(!this.exact)this.pool.prepare(s,media,time)
    const index=Math.round(time*s.fps)
    cache?.noteFrame(index,playing)
    const version=cache?.version
    const reusable=cache&&Math.abs(index-time*s.fps)<1e-5&&time<Math.max(end,...s.subtitles.map(q=>q.endSec))-1e-7
    // Draw immediately. Native playback remains the audio clock on a cache hit.
    const liveVideo=playing&&rate>0&&s.clips.some(c=>c.kind==='video'&&s.tracks[c.track].visible&&
      time>=c.start-1e-7&&time<c.start+c.duration-1e-7)
    if(reusable&&(!liveVideo||cache.canPlay(index))&&cache.paint(index,canvas)){
      try{
        // Do not pause a running video at isolated cache hits. The following
        // frame may be uncached, even if audio is muted or on a separate lane.
        if(playing&&rate>0)await Promise.all(s.clips.map(c=>{
          if(time<c.start-1e-7||time>=c.start+c.duration-1e-7||!c.mediaId)return
          const m=media.find(m=>m.id===c.mediaId)
          if(m&&((c.kind==='video'&&s.tracks[c.track].visible)||(m.hasAudio&&!c.muted)))
            return this.pool.source(m,c,s,Math.max(0,time-c.start)).then(source=>{
              // Chromium throttles hidden video surfaces that are never sampled.
              // Keep its presentation queue current across a run of cache hits.
              if(c.kind==='video'&&source instanceof HTMLVideoElement&&typeof VideoFrame!=='undefined'){
                try{new VideoFrame(source).close()}catch{/* cold entry still has a cached picture */}
              }
            })
        }))
      }finally{if(this.generation===gen)this.pool.end()}
      return
    }
    const load=async(raw:Clip,t:number,ghost=false):Promise<Layer>=>{
      const c=evaluate(raw,t), m=media.find(m=>m.id===c.mediaId)
      const layer:Layer={t,c,clip:c.clipBelow}
      if(c.kind==='text')await ensureFont(c.text)
      if(gen!==this.generation)return layer
      if(m&&(c.kind!=='audio'||playing))layer.source=await this.pool.source(m,raw,s,t,ghost)
      if(c.cutout?.enabled&&layer.source)await prepareMatte(c.cutout,layer.source instanceof HTMLImageElement?layer.source:undefined)
      if(gen===this.generation&&!ghost&&c.fadeIn>t&&(c.transition==='dissolve'||c.transition==='push')){
        const prev=s.clips.find(p=>p.track===c.track&&p.kind!=='audio'&&Math.abs(p.start+p.duration-c.start)<1e-5)
        if(prev)layer.prev=await load({...prev,fadeOut:0},prev.duration+t,true)
      }
      return layer
    }
    const current=s.clips.filter(c=>time>=c.start-1e-7&&time<c.start+c.duration-1e-7).sort((a,b)=>a.track-b.track)
    let layers:Layer[]
    try{
      layers=(await Promise.all(current.map(c=>{
        const audible=playing&&media.find(m=>m.id===c.mediaId)?.hasAudio&&!c.muted
        if(!(s.tracks[c.track].visible&&c.kind!=='audio')&&!audible)return undefined
        return load(c,Math.max(0,time-c.start))
      }))).filter((v):v is Layer=>!!v&&v.c.kind!=='audio'&&s.tracks[v.c.track].visible)
    }finally{if(this.generation===gen)this.pool.end()}
    if(gen!==this.generation)return
    if(s.subVisible && s.subtitles.length)await ensureFont(s.subStyle)
    if(gen!==this.generation)return
    const w=Math.max(1,Math.round(s.width*scale)),h=Math.max(1,Math.round(s.height*scale))
    // Capture and draw the very same immutable decoder frame. Reading a
    // timestamp after drawImage(video) can observe the NEXT native picture.
    const retain=reusable&&cache.wants(index,playing)
    const held:VideoFrame[]=[]
    const samples:Sample[]=[]
    let valid=!!retain
    try{
      if(playing&&retain)for(const layer of layers){
        if(layer.prev){valid=false;break}
        if(layer.c.kind!=='video')continue
        if(!(layer.source instanceof HTMLVideoElement)||typeof VideoFrame==='undefined'){valid=false;break}
        try{
          const decoded=new VideoFrame(layer.source)
          held.push(decoded)
          layer.source=decoded
          if(!decoded.duration){valid=false;break}
          samples.push({clip:layer.c,pts:decoded.timestamp,duration:decoded.duration})
        }catch{valid=false;break}
      }
      const dst=context(canvas,w,h)
      if(!this.transparent){dst.fillStyle='#000';dst.fillRect(0,0,w,h)}
      for(let i=0;i<layers.length;i++){
        const l=layers[i],keepMask=!l.clip&&!!layers[i+1]?.clip
        if(l.clip&&!clipBase(layers,l))continue
        const mix=l.prev?clamp(l.t/l.c.fadeIn,0,1):1,slide=l.c.transition==='push'
        if(l.prev)this.draw(dst,s,l.prev,luts,slide?-mix:0,1,false,l.clip)
        this.draw(dst,s,l,luts,slide?1-mix:0,slide?1:mix,keepMask,l.clip)
      }
      captions(dst,s,time)
    }finally{for(const f of held)f.close()}
    if(!valid||!cache)return
    if(playing){
      const actual=exactIndex(s,index,samples)
      if(actual!==undefined&&cache.wants(actual,true))cache.capture(actual,canvas,version!)
    }else await cache.store(index,canvas,version!).catch(()=>{/* preview survives allocation failures */})

  }
}

// Detached, exact-time render for internal consumers. No timeline seek, selection,
// screenshots, host requests or changes to the interactive decoder pool.
export async function captureFrame(project:import('./types').Project,request:{
  sequenceId?:string;frame:number;scale?:number;registry?:LutRegistry;signal?:AbortSignal
}):Promise<Blob>{
  validateProject(project)
  const seq=project.sequences.find(s=>s.id===(request.sequenceId??project.active))
  const {frame,scale=1,signal}=request
  if(!seq||!Number.isSafeInteger(frame)||frame<0||!Number.isFinite(scale)||scale<=0||scale>1)throw Error(ui("预览时间或尺寸无效"))
  const t=frame/seq.fps
  if(!seq.clips.some(c=>c.start+c.duration>t+1e-7)&&!seq.subtitles.some(s=>s.endSec>t+1e-7))throw Error(ui("帧超出序列范围"))
  signal?.throwIfAborted()
  const compositor=new Compositor(true),canvas=surface()
  const release=()=>compositor.dispose()
  signal?.addEventListener('abort',release,{once:true})
  try{
    await compositor.render(canvas,seq,project.media,t,request.registry??new Map(),scale)
    signal?.throwIfAborted()
    return await new Promise<Blob>((resolve,reject)=>canvas.toBlob(png=>png?resolve(png):reject(Error(ui("预览编码失败"))),'image/png'))
  }finally{
    signal?.removeEventListener('abort',release)
    if(!signal?.aborted)release()
    canvas.width=canvas.height=0
  }
}
