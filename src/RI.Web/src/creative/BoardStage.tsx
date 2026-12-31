import {tr as localLabel} from '../utils/uiLanguage.ts'
import {useCanvasView} from './useCanvasView'
import {ViewerQuickCropOverlay} from '../components/canvas/ViewerQuickEditBar'
import type {CropState} from './CanvasTools'
import {useEffect,useLayoutEffect,useRef,useState,type PointerEvent} from 'react'
import {createProPreview,imageEditGeometry,type ImageRecipe} from '../utils/imageEditing'
import {measureTextLayer,type CreativeLayer as Layer} from '../utils/creativeLayers'
import {imageByKey} from '../utils/creativeImages'
import {transformCreative,transformable} from '../utils/creativeOps'
import {ensureLayersFonts} from '../utils/fontRender'
import {prepareCreative} from '../utils/creativeResources'
import {prepareMatte} from '../utils/personMatte'
import type {LutRegistry} from '../utils/imageCpuPipeline'
import {labels,newDrawing,type BoardDoc,type Tool} from './boardModel'
import {areaBox,bbox,clamp,hitMark,makeMark,pointsInCanvas,snapEnd,type MarkStyle,type Pt} from './marks'
import type {useBoardHistory} from './useBoardHistory'

type Props={
 view:React.RefObject<{fit:()=>void;actual:()=>void}|null>;setPercent:(n:number)=>void
 crop?:CropState;setCrop:(s:CropState)=>void;quiet:boolean
 source:HTMLImageElement;recipe:ImageRecipe;registry:LutRegistry;doc:BoardDoc;id:string;ids:string[];en:boolean
 tool:Tool;pen:MarkStyle;select:(id:string)=>void;setTool:(value:Tool)=>void;setPen:(p:MarkStyle)=>void
 send:ReturnType<typeof useBoardHistory>['send'];addText:(x:number,y:number)=>void
 fail:(message:string)=>void;scale:number;zoom:(n:number)=>void
}
function layerBox(layer:Layer,w:number,h:number,ctx:CanvasRenderingContext2D){
 const k=layer.scale??1,cx=(layer.x??.5)*w,cy=(layer.y??.5)*h
 let width=0,height=0
 if(layer.mark){
   const local=areaBox(layer,w,h)
   if(local){
     const {rx,ry,rotation}=local
     return {x:cx-rx-4,y:cy-ry-4,w:2*rx+8,h:2*ry+8,cx,cy,rotation}
   }
   const points=pointsInCanvas(layer,w,h).map(p=>({x:p.x*w,y:p.y*h}))
   const rect=bbox(points),gap=layer.mark.type==='number'?k*layer.mark.head*w/1000+6:6
   return {x:rect.x-gap,y:rect.y-gap,w:rect.w+gap*2,h:rect.h+gap*2,cx:rect.cx,cy:rect.cy,rotation:0}
 }
 if(layer.kind==='text'){
   const box=measureTextLayer(ctx,layer,w)
   width=box.boxW*k;height=box.boxH*k
 }else if(layer.kind==='image'){
   const img=layer.imageKey?imageByKey(layer.imageKey):undefined
   const scale=img?k*Math.min(w/img.naturalWidth,h/img.naturalHeight):k
   width=scale*(img?.naturalWidth??w)*Math.abs(layer.stretchX??1)
   height=scale*(img?.naturalHeight??h)*Math.abs(layer.stretchY??1)
 }
 return {x:cx-width/2,y:cy-height/2,w:width,h:height,cx,cy,rotation:layer.rotation??0}
}
type Drag={type:'move'|'draw'|'scale'|'rotate'|'start'|'end';layer:Layer;start:Pt;original:BoardDoc;points:Pt[];id:number}
export function BoardStage({view,setPercent,crop,setCrop,quiet,source,recipe,registry,doc,id,ids,en,tool,pen,select,setTool,setPen,send,addText,fail,scale,zoom}:Props){
 const [area,size]=useState({w:1,h:1})
 const stage=useRef<HTMLDivElement>(null),canvas=useRef<HTMLCanvasElement>(null),paper=useRef<HTMLDivElement>(null)
 const surface=useCanvasView(stage,scale,zoom)
 const [version,drawn]=useState(0)
 const engine=useRef<ReturnType<typeof createProPreview>|null>(null)
 const drag=useRef<Drag|null>(null)
 const [guides,guide]=useState({x:false,y:false})
 const selected=doc.layers.find(l=>l.id===id)
 const current={...recipe,...doc}
 const geometry=imageEditGeometry(current,source.naturalWidth,source.naturalHeight)
 const fit=Math.max(.001,Math.min(1,(area.w-52)/geometry.width,(area.h-52)/geometry.height))
 const factor=fit*scale
 useLayoutEffect(()=>{
   view.current={fit:surface.fit,actual:()=>{surface.fit();zoom(1/fit)}}
   setPercent(Math.round(factor*100))
 })
 const w=Math.max(1,Math.round(geometry.width*factor)),h=Math.max(1,Math.round(geometry.height*factor))
 useLayoutEffect(()=>{
  const host=stage.current!
  const observer=new ResizeObserver(()=>size({w:host.clientWidth,h:host.clientHeight}))
  observer.observe(host)
  return ()=>observer.disconnect()
 },[])
 useEffect(()=>{
  const session=createProPreview()
  engine.current=session
  return ()=>{engine.current=null;session.dispose()}
 },[source])
 const keys=doc.layers.filter(l=>l.visible).map(l=>l.imageKey??l.imageDataUrl?.slice(-24)).filter(Boolean).join('|')
 const fonts=doc.layers.map(l=>l.text?.fontFamily||'').join('|')
 const [ready,loaded]=useState('')
 useEffect(()=>{
  let active=true,release:(()=>void)|undefined
  void prepareCreative(doc.layers.filter(l=>l.visible)).then(stop=>{
    if(!active){stop();return}
    release=stop
    return ensureLayersFonts(doc.layers).then(()=>{if(active){loaded(keys);drawn(n=>n+1)}})
  }).catch(e=>{if(active)fail(String(e))})
  return ()=>{active=false;release?.()}
 },[source,keys,fonts])
 useEffect(()=>{
  let live=true
  if(ready!==keys)return
  const raf=requestAnimationFrame(async()=>{
   try{
     await prepareMatte(doc.person,source)
     if(!live||!engine.current||!canvas.current)return
     engine.current.render(canvas.current,source,current,Math.max(960,Math.min(2048,Math.max(w,h)*devicePixelRatio)),{lutRegistry:registry,skipHistogram:true})
     drawn(n=>n+1)
   }catch(e){if(live)fail(String(e))}
  })
  return ()=>{live=false;cancelAnimationFrame(raf)}
 },[source,recipe,doc,registry,keys,ready,w,h,fonts])
 const measure=useRef<CanvasRenderingContext2D|null>(null)
 measure.current??=document.createElement('canvas').getContext('2d')!
 const context=measure.current
 const box=selected&&transformable(selected)?layerBox(selected,w,h,context):null
 const point=(e:{clientX:number;clientY:number}):Pt=>{
   const r=paper.current!.getBoundingClientRect()
   return {x:(e.clientX-r.left)/r.width,y:(e.clientY-r.top)/r.height}
 }
 function hit(p:Pt){
  return [...doc.layers].reverse().find(l=>{
   if(!transformable(l))return false
   if(l.mark)return hitMark(p,l,w,h)
   const b=layerBox(l,w,h,context),dx=p.x*w-b.cx,dy=p.y*h-b.cy,a=b.rotation*Math.PI/180
   return Math.abs(dx*Math.cos(a)+dy*Math.sin(a))<=b.w*.5+3&&Math.abs(dy*Math.cos(a)-dx*Math.sin(a))<=b.h*.5+3
  })
 }
 function begin(e:PointerEvent<HTMLDivElement>){
   if(quiet||crop||e.button!==0||drag.current||!e.isPrimary)return
   e.preventDefault();e.stopPropagation()
   e.currentTarget.closest<HTMLElement>('[data-edit-board]')?.focus({preventScroll:true})
   const p=point(e)
   if(tool==='picker'){
     if(!canvas.current)return
     const c=canvas.current
     const rgb=c.getContext('2d')?.getImageData(Math.floor(clamp(p.x,0,.9999)*c.width),Math.floor(clamp(p.y,0,.9999)*c.height),1,1).data
     if(rgb)setPen({...pen,color:'#'+[...rgb.slice(0,3)].map(n=>n.toString(16).padStart(2,'0')).join('')})
     return
   }
   const handle=(e.target as HTMLElement).dataset.handle as Drag['type']|undefined
   const target=handle?selected:hit(p)
   if(tool==='erase'){
     if(target?.kind==='mark')send('edit',{...doc,layers:doc.layers.filter(l=>l.id!==target.id)})
     return
   }
   if(tool==='text'){addText(p.x,p.y);return}
   if(tool==='select'){
     if(!target||!ids.includes(target.id))select(target?.id??'layer-base')
     if(!target)return
     drag.current={type:handle??'move',start:p,layer:target,original:doc,points:[],id:e.pointerId}
   }else{
     if(doc.layers.length>=32){fail(en?'Maximum 32 layers':localLabel('最多 32 个图层'));return}
     const style=tool==='highlight'?{...pen,width:Math.max(22,pen.width)}:pen
     const layer=makeMark(newDrawing(tool),labels[tool][Number(en)],tool,[p,p],style)
     drag.current={type:'draw',start:p,layer,original:doc,points:[p],id:e.pointerId}
     select(layer.id)
   }
   e.currentTarget.setPointerCapture(e.pointerId)
 }
 function update(e:PointerEvent<HTMLDivElement>,finish=false){
   const d=drag.current
   if(!d||d.id!==e.pointerId)return
   const {layer,start:s,original,type}=d
   const p=point(e)
   let next=original.layers
   if(type==='draw'){
     const m=layer.mark!
     const end=e.shiftKey?snapEnd(s,p,w/h,['ellipse','rect','spot'].includes(m.type)):p
     const a=e.altKey?{x:s.x*2-end.x,y:s.y*2-end.y}:s
     const free=m.type==='ink'||m.type==='highlight'
     if(free&&d.points.length<4095){
      const prev=d.points.at(-1)!
      if(Math.hypot((end.x-prev.x)*w,(end.y-prev.y)*h)>1.2)d.points.push(end)
     }
     const pts=free?[...d.points,end]:m.type==='number'?[s,s]:[a,end]
     if(finish&&m.type!=='number'&&!free&&Math.hypot((a.x-end.x)*w,(a.y-end.y)*h)<2){cancel();return}
     const mark=makeMark(layer.id,layer.name,m.type,pts,m)
     next=[...next,mark]
     if(finish&&m.type==='number')setPen({...pen,number:Math.min(999,pen.number+1)})
   }else if(type==='start'||type==='end'){
     const m=layer.mark!
     const pts=pointsInCanvas(layer,w,h)
     pts[type==='start'?0:pts.length-1]=p
     const mark=makeMark(layer.id,layer.name,m.type,pts,m)
     next=next.map(l=>l===layer?{...l,...mark,opacity:l.opacity,blendMode:l.blendMode}:l)
   }else{
     const center={x:layer.x??.5,y:layer.y??.5}
     const ax=(s.x-center.x)*w,ay=(s.y-center.y)*h,bx=(p.x-center.x)*w,by=(p.y-center.y)*h
     let dx=0,dy=0,k=1,degrees=0
     if(type==='move'){
       dx=(p.x-s.x)*w;dy=(p.y-s.y)*h
       const x=!e.altKey&&Math.abs(center.x*w+dx-w/2)<5,y=!e.altKey&&Math.abs(center.y*h+dy-h/2)<5
       if(x)dx=(.5-center.x)*w
       if(y)dy=(.5-center.y)*h
       guide({x,y})
     }else if(type==='scale')k=Math.max(.01,Math.hypot(bx,by)/Math.max(1,Math.hypot(ax,ay)))
     else{
       degrees=(Math.atan2(by,bx)-Math.atan2(ay,ax))*180/Math.PI
       if(e.shiftKey)degrees=Math.round(degrees/15)*15
     }
     if(!dx&&!dy&&k===1&&!degrees&&finish){cancel();return}
     next=transformCreative(next,ids.includes(layer.id)?ids:[layer.id],w,h,dx,dy,k,degrees)
   }
   send(finish?'edit':'draft',{...original,layers:next})
   if(finish){
     drag.current=null;guide({x:false,y:false})
     if(type==='draw'&&layer.mark&&!['ink','highlight','number'].includes(layer.mark.type))setTool('select')
   }
 }
 function cancel(){
   if(!drag.current)return
   drag.current=null;guide({x:false,y:false});send('cancel')
 }
 return <div ref={stage} className="cb-stage" data-pan={surface.space} {...surface.events}>
  <div className="cb-mat">
   <div className="cb-paper" data-canvas-tool={tool} ref={paper} style={{width:w,height:h,transform:'translate('+surface.pan.x+'px,'+surface.pan.y+'px)'}}
     onPointerDown={begin} onPointerMove={e=>update(e)} onPointerUp={e=>update(e,true)}
     onLostPointerCapture={cancel} onPointerCancel={cancel}
     onDoubleClick={e=>{const layer=hit(point(e));if(layer?.text)document.querySelector<HTMLTextAreaElement>('[data-board-text]')?.select()}}>
     <canvas ref={canvas} data-artboard={version}/>
     {guides.x&&<i className="cb-guide cb-x"/>}{guides.y&&<i className="cb-guide cb-y"/>}
     {crop&&<ViewerQuickCropOverlay crop={crop.rect} aspect={crop.aspect} onChange={rect=>setCrop({...crop,rect})}/>}
     {!quiet&&!crop&&box&&tool==='select'&&selected&&<>
       <div className="cb-box" style={{left:box.x,top:box.y,width:box.w,height:box.h,transform:'rotate('+box.rotation+'deg)'}}>
         <i data-handle="scale"/><i data-handle="rotate"/>
       </div>
       {selected.mark&&['line','arrow','lens'].includes(selected.mark.type)&&pointsInCanvas(selected,w,h).map((p,i)=>
         <i key={i} className="cb-anchor" style={{top:p.y*h,left:p.x*w}} data-handle={i?'end':'start'}/>)}
     </>}
   </div>
  </div>
 </div>
}
