import { tr as ui } from '../../../utils/uiLanguage.ts'
import { fresh, validateProject, newClip } from './project.ts'
import { type Project, type Sequence, type Clip, type Media, type Kind } from './types.ts'
import { withClip } from './timelineOps.ts'

// A command returns immutable state. No UI selection, keyboard, bridge or DOM is required.
// Validate every step on a private draft. A rejected step never publishes intermediate edits.
export type Edit = (p:Project)=>Project
export const activeSequence=(p:Project)=>p.sequences.find(s=>s.id===p.active)!
export const editSequence=(edit:(s:Sequence,p:Project)=>Sequence,id?:string):Edit=>p=>{
  const base=p.sequences.find(s=>s.id===(id??p.active))
  if(!base)throw Error(ui("序列不存在"))
  const next=edit(base,p)
  if(next.id!==base.id)throw Error(ui("序列标识已改变"))
  return next===base?p:{...p,sequences:p.sequences.map(s=>s===base?next:s)}
}
export const editClip=(id:string,edit:(clip:Clip,s:Sequence)=>Clip,sequenceId?:string):Edit=>editSequence(s=>{
  const clip=s.clips.find(c=>c.id===id)
  if(!clip)throw Error(ui("找不到片段"))
  const result=edit(clip,s)
  if(result.id!==id)throw Error(ui("片段标识已改变"))
  return result===clip?s:withClip(s,result)
},sequenceId)
export const importMedia=(media:Media[]):Edit=>p=>({...p,media:[...p.media,...media.filter(m=>!p.media.some(x=>x.id===m.id))]})
export const insertClip=(kind:Kind,time:number,track?:number,mediaId?:string):Edit=>editSequence((s,p)=>{
  const m=p.media.find(x=>x.id===mediaId)
  const clip=newClip(s,kind,time,m,track)
  return {...s,clips:[...s.clips,clip]}
})

// Share frozen snapshots and unchanged subtrees. A mistaken mutating edit cannot
// change the visible project or undo history before a later batch step fails.
function seal<T>(value:T):T {
  if(value && typeof value==='object' && !Object.isFrozen(value) && !ArrayBuffer.isView(value)){
    Object.freeze(value)
    for(const item of Object.values(value))seal(item)
  }
  return value
}
export class CutSession{
  private current:Project
  private saved:Project
  private past:Project[]=[]
  private future:Project[]=[]
  private last=''
  private when=0
  private listeners=new Set<()=>void>()
  revision=0
  constructor(p=fresh()){validateProject(p);this.saved=this.current=seal(p)}
  get dirty(){return this.saved!==this.current}
  get canUndo(){return !!this.past.length}
  get canRedo(){return !!this.future.length}
  read=()=>this.current
  subscribe=(fn:()=>void)=>{this.listeners.add(fn);return ()=>{this.listeners.delete(fn)}}
  private publish(next:Project){this.current=next;this.revision++;this.listeners.forEach(fn=>fn());return next}
  apply(steps:Edit|readonly Edit[],options:{revision?:number;merge?:string}={}){
    if(options.revision!==undefined&&options.revision!==this.revision)throw Error(ui("工程已变化，请重新读取后再操作"))
    let state=this.current
    for(const step of typeof steps==='function'?[steps]:steps){
      const next=step(state)
      if(next!==state)validateProject(next,state)
      state=seal(next)
    }
    if(state===this.current)return state
    const now=Date.now()
    if(!options.merge||this.last!==options.merge||now-this.when>550||this.saved===this.current){
      this.past.push(this.current);if(this.past.length>70)this.past.shift()
    }
    this.future=[];this.last=options.merge??'';this.when=now
    return this.publish(state)
  }
  undo(){const prev=this.past.pop();if(prev){this.future.push(this.current);this.last='';this.publish(prev)}}
  redo(){const next=this.future.pop();if(next){this.past.push(this.current);this.last='';this.publish(next)}}
  markSaved(snapshot:Project){this.saved=snapshot;this.last='';this.publish(this.current)}
  reset(p:Project,recovered=false){
    validateProject(p);this.past=[];this.future=[];this.last=''
    this.saved=recovered?fresh():seal(p)
    this.publish(p)
  }
}
