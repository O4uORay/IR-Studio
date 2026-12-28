import { tr as ui, useInterfaceLanguage as useUiLocale } from '../../utils/uiLanguage.ts'
import {useRef,useState,type PointerEvent as PE} from 'react'
import {drag,type Frame} from '../../utils/artGeometry'

const handles=['nw','n','ne','e','se','s','sw','w']
const arrows=new Map<number,string>()
function rotationCursor(angle:number){
 const k=(Math.round(angle/15)%24+24)%24
 if(!arrows.has(k)){
   const svg='<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><g transform="rotate('+k*15+' 16 16)" fill="none" stroke-linejoin="round" stroke-linecap="round">'+
     ['white','black'].map((c,i)=>'<path stroke="'+c+'" stroke-width="'+(i?1.7:4)+'" d="M6 24Q6 7 24 7 M2 19L6 24 11 19 M19 2L24 7 19 12"/>').join('')+'</g></svg>'
   arrows.set(k,'url("data:image/svg+xml,'+encodeURIComponent(svg)+'") 16 16, grab')
 }
 return arrows.get(k)!
}
type Gesture={start:Frame;handle:string;x:number;y:number;id:number;cx:number;cy:number;previous:number;degrees:number}
export function TransformBox({frame:f,zoom:z,update,pan}:{frame:Frame;zoom:number;update:(f:Frame)=>void;pan:boolean}){
  useUiLocale()

 const held=useRef<Gesture|undefined>(undefined)
 const [rotating,setRotating]=useState(false)
 function down(e:PE<HTMLDivElement>){
   if(e.button!==0||pan||held.current)return
   e.preventDefault();e.stopPropagation()
   const rect=e.currentTarget.getBoundingClientRect()
   const target=(e.target as HTMLElement).dataset
   const handle=target.corner?'rotate':target.handle||'move'
   const cx=rect.left+rect.width/2,cy=rect.top+rect.height/2
   held.current={handle,start:f,id:e.pointerId,x:e.clientX,y:e.clientY,cx,cy,previous:Math.atan2(e.clientY-cy,e.clientX-cx),degrees:f.angle}
   setRotating(handle==='rotate')
   try{e.currentTarget.setPointerCapture(e.pointerId)}catch{/* synthetic test */}
 }
 function move(e:PE<HTMLDivElement>){
   const d=held.current
   if(!d||e.pointerId!==d.id)return
   if(d.handle==='rotate'){
     const a=Math.atan2(e.clientY-d.cy,e.clientX-d.cx),step=a-d.previous
     d.degrees+=Math.atan2(Math.sin(step),Math.cos(step))*180/Math.PI
     d.previous=a
     update({...d.start,angle:e.shiftKey?Math.round(d.degrees/15)*15:d.degrees})
   }else update(drag(d.start,d.handle,(e.clientX-d.x)/z,(e.clientY-d.y)/z,0,0))
 }
 const release=()=>{held.current=undefined;setRotating(false)}
 return <div className="art-frame" style={{left:f.x,top:f.y,width:f.w,height:f.h,transform:'rotate('+f.angle+'deg)',pointerEvents:pan?'none':'auto',outlineWidth:1/z,cursor:rotating?'grabbing':'move'}}
 onPointerDown={down} onLostPointerCapture={release} onPointerUp={release} onPointerCancel={release} onPointerMove={move}>
 {handles.map((h,i)=>i%2?null:<span key={h} data-corner={h} title={ui("旋转 · Shift 吸附 15°")}
 style={{left:h.includes('w')?0:'100%',top:h.includes('n')?0:'100%',transform:'rotate('+i*45+'deg) scale('+1/z+')',cursor:rotationCursor(f.angle+i*45)}}/>)}
 {handles.map((h,i)=><i key={h} data-handle={h} style={{left:h.includes('w')?0:h.includes('e')?'100%':'50%',top:h.includes('n')?0:h.includes('s')?'100%':'50%',transform:'translate(-50%,-50%) scale('+1/z+')',cursor:handles[(i+Math.round(f.angle/45)%8+8)%8]+'-resize'}}/>)}
 <i data-handle="rotate" title={ui("旋转")} style={{left:'50%',top:-25/z,transform:'translate(-50%,-50%) scale('+1/z+')'}}>↻</i>
 {rotating&&<output style={{transform:'translate(-50%,-50%) rotate('+-f.angle+'deg) scale('+1/z+')'}}>{(f.angle%360).toFixed(1)}°</output>}
 </div>
}

export function cursor(el:HTMLDivElement|null,r:DOMRect,e:{clientX:number;clientY:number},d:number){
 if(!el)return
 const x=e.clientX-r.left,y=e.clientY-r.top
 el.hidden=x<0||y<0||x>r.width||y>r.height
 el.style.transform='translate('+x+'px,'+y+'px) translate(-50%,-50%)'
 el.style.width=el.style.height=Math.max(3,d)+'px'
 el.dataset.dot=String(d<12)
}

