import { tr as ui } from '../../../utils/uiLanguage.ts'
import {useState,useRef,useEffect, type PointerEvent as Pointer} from 'react'
import {closestT,insertKnot,translateKnot,type XY,type Knot,type PenPath,type Contour} from '../../../utils/penPath'
import './pen.css'
export type NodeRef={ci:number;ki:number}
export const pstr=(p:XY,w:number,h:number)=>p.x*w+' '+p.y*h
const handle=(p:XY,d:XY,k:number)=>({x:p.x+d.x*k,y:p.y+d.y*k})
const segment=(a:Knot,b:Knot,w:number,h:number)=>'M'+pstr(a,w,h)+'C'+pstr(a.b??a,w,h)+' '+pstr(b.a??b,w,h)+' '+pstr(b,w,h)
function update(path:PenPath,i:number,c:Contour){const list=path.slice();list[i]=c;return list}
function edit(path:PenPath,ci:number,ki:number,point:Knot){
 const c=path[ci],points=c.points.slice()
 points[ki]=point
 return update(path,ci,{...c,points})
}
export function deleteNode(path:PenPath,selected:NodeRef){
 const c=path[selected.ci];if(!c)return path
 const points=c.points.filter((_,k)=>k!==selected.ki)
 return points.length?update(path,selected.ci,{points,closed:c.closed&&points.length>=3}):path.filter((_,i)=>i!==selected.ci)
}
export function closeContour(path:PenPath):PenPath{
 const c=path.at(-1)
 return c&&!c.closed&&c.points.length>=3?update(path,path.length-1,{...c,closed:true}):path
}
export function useDrawingHistory<T>(initial:T,previous?:(value:T)=>T[]){
 const [state,put]=useState(()=>({past:previous?.(initial)??[],now:initial,future:[] as T[]}))
 function change(now:T){put(s=>s.now===now?s:{past:[...s.past.slice(-59),s.now],now,future:[]})}
 function undo(){put(s=>s.past.length?{past:s.past.slice(0,-1),now:s.past.at(-1)!,future:[s.now,...s.future]}:s)}
 function redo(){put(s=>s.future.length?{past:[...s.past,s.now],now:s.future[0],future:s.future.slice(1)}:s)}
 // A brush double-click is a zoom gesture. Restore the exact pre-tap
   // history, including an existing redo branch, instead of undoing a dot.
   const restore=()=>put(state)
   return {now:state.now,change,undo,redo,restore,canUndo:!!state.past.length,canRedo:!!state.future.length}
}
export type PenTool='pen'|'direct'|'corner'|'remove'
export default function PathSurface({path,width:w,height:h,selected,select,commit,preview,tool='pen',disabled=false,onMenu}:{
 path:PenPath;width:number;height:number;selected?:NodeRef;select:(s?:NodeRef)=>void;commit:(path:PenPath)=>void;preview?:(path:PenPath|undefined)=>void
 tool?:PenTool;disabled?:boolean;onMenu?:(x:number,y:number)=>void
}){
 const surface=useRef<SVGSVGElement>(null)
 const [draft,set]=useState<PenPath>(),list=draft??path
 const open=list.at(-1)?.closed===false
 const drag=useRef<((e?:globalThis.PointerEvent)=>void)|null>(null)
 useEffect(()=>()=>drag.current?.(),[])
 function down(e:Pointer<SVGSVGElement>){
   if(disabled||e.button!==0||drag.current)return
   const root=e.currentTarget
   e.preventDefault();e.stopPropagation()
   const screen=root.getScreenCTM()?.inverse();if(!screen)return
   const coordinate=(ev:{clientX:number;clientY:number})=>{
     const p=new DOMPoint(ev.clientX,ev.clientY).matrixTransform(screen)
     return {x:p.x/w,y:p.y/h}
   }
   const hit=e.target as SVGElement,start=coordinate(e)
   const cmd=hit.dataset.act
   let ci=Number(hit.dataset.c),ki=Number(hit.dataset.k)
   let initial=path,creating=false
   if(cmd==='knot'&&open&&ci===path.length-1&&ki===0&&path[ci].points.length>=3&&!e.ctrlKey&&tool==='pen'){
     commit(closeContour(path));select({ci,ki});return
   }
   if(cmd==='knot'&&(tool==='remove'||e.metaKey)){
     commit(deleteNode(path,{ci,ki}));select();return
   }
   if(cmd==='edge'){
     const c=path[ci],next=c.points[(ki+1)%c.points.length]
     initial=update(path,ci,insertKnot(c,ki,closestT(c.points[ki],next,start,w/h)));ki++
   }else if(!cmd){
     if(tool==='direct'||tool==='remove'||e.ctrlKey){select();return}
     ci=open?path.length-1:path.length
     const points=open?path[ci].points:[]
     let point=start
     if(e.shiftKey&&points.length){
       const last=points.at(-1)!,dx=(start.x-last.x)*w,dy=(start.y-last.y)*h
       const angle=Math.round(Math.atan2(dy,dx)/(Math.PI/4))*Math.PI/4
       point={x:last.x+Math.cos(angle)*Math.hypot(dx,dy)/w,y:last.y+Math.sin(angle)*Math.hypot(dx,dy)/h}
     }
     ki=points.length;creating=true
     initial=update(path,ci,{closed:false,points:[...points,point]})
   }
   const node=initial[ci]?.points[ki]
   if(!node)return
   const corner=cmd==='knot'&&(tool==='corner'||e.altKey)
   if(corner)initial=edit(initial,ci,ki,{x:node.x,y:node.y})
   select({ci,ki})
   let current=initial
   set(current)
   function move(ev:globalThis.PointerEvent){
     const curr=coordinate(ev)
     const dx=curr.x-start.x,dy=curr.y-start.y
     const d={x:dx,y:dy}
     let point:Knot
     if(creating||corner){
       point={...node,b:handle(node,d,1),a:ev.altKey?undefined:handle(node,d,-1)}
     }else if(cmd==='a'||cmd==='b'){
       point={...node,[cmd]:curr}
       const other=cmd==='a'?'b':'a',opp=node[other]
       if(!ev.altKey&&opp){
         const len=Math.hypot((opp.x-node.x)*w,(opp.y-node.y)*h)
         const dist=Math.hypot((curr.x-node.x)*w,(curr.y-node.y)*h)
         if(dist>0)point[other]=handle(node,{x:curr.x-node.x,y:curr.y-node.y},-len/dist)
       }
     }else point=translateKnot(node,d)
     current=edit(initial,ci,ki,point);set(current);preview?.(current)
   }
   const end=(ev?:globalThis.PointerEvent)=>{
     window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',end)
     window.removeEventListener('pointercancel',end);window.removeEventListener('keydown',esc,true)
     drag.current=null;set(undefined);preview?.(undefined)
     if(ev?.type==='pointerup')commit(current)
   }
   const esc=(ev:KeyboardEvent)=>{if(ev.key==='Escape'){ev.preventDefault();ev.stopImmediatePropagation();end()}}
   window.addEventListener('pointermove',move);window.addEventListener('pointerup',end)
   window.addEventListener('pointercancel',end);window.addEventListener('keydown',esc,true)
   drag.current=end
 }
 return <svg data-pen-surface className={'ir-pen-surface pen-'+tool} ref={surface} width={w} height={h}
   style={{pointerEvents:disabled?'none':undefined}} onPointerDown={down}
   onContextMenu={e=>{e.preventDefault();e.stopPropagation();onMenu?.(e.clientX,e.clientY)}} onDoubleClick={e=>e.stopPropagation()}>
   {list.map((c,ci)=><g key={ci}>
     {c.points.map((p,k)=>{
       const q=c.points[(k+1)%c.points.length]
       if(!c.closed&&k===c.points.length-1)return null
       const d=segment(p,q,w,h)
       return <g key={k}>
         <path d={d} className="pen-halo"/><path d={d} className="pen-edge"/>
         <path d={d} className="pen-hit" data-act="edge" data-c={ci} data-k={k}/>
       </g>
     })}
     {c.points.map((p,k)=>{
       const hot=ci===selected?.ci&&selected.ki===k
       const closing=open&&ci===list.length-1&&!k&&c.points.length>=3
       return <g key={k}>
         {hot&&(['a','b'] as const).map(side=>{
           const ctrl=p[side];if(!ctrl)return null
           return <g key={side}><line x1={p.x*w} y1={p.y*h} x2={ctrl.x*w} y2={ctrl.y*h}/>
             <circle cx={ctrl.x*w} cy={ctrl.y*h} r={4.3} data-act={side} data-c={ci} data-k={k}/></g>
         })}
         <rect x={p.x*w-4} y={p.y*h-4} width="8" height="8" rx={closing?4:1} data-act="knot" data-c={ci} data-k={k} data-selected={hot}>
           <title>{closing?ui("单击闭合路径"):ui("拖动锚点 · Alt 转换手柄")}</title>
         </rect>
       </g>
     })}
   </g>)}
 </svg>
}
