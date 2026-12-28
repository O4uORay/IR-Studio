// In-process adapters only. The caller supplies explicit permissions per open
// document. No facility to select a path, forward a bridge method or start a server.
import type {Asset} from '../types'
import {changeCharacters, type Attribution,type ImageCharacters} from './imageCharacters.ts'
import {readAssetNote,updateAssetNote} from './assetNotes.ts'
import {CutSession,editClip,editSequence,type Edit} from '../components/canvas/cut/session.ts'
import {setValue} from '../components/canvas/cut/automation.ts'
import {splitSelection,removeSelection} from '../components/canvas/cut/timelineOps.ts'

export type DocumentTarget={documentId:string;revision:number}
type Permission='read'|'edit'|'preview'
export type Grant=(id:string,permission:Permission)=>boolean
export function requireTarget(target:DocumentTarget,actual:DocumentTarget,permission:Permission,grant:Grant){
  if(!actual.documentId||target.documentId!==actual.documentId||!Number.isSafeInteger(target.revision)||
     target.revision!==actual.revision)throw Error('请重新读取目标文档和修订号')
  if(grant(actual.documentId,permission)!==true)throw Error('未授权')
}
export function page<T>(items:readonly T[],offset=0,limit=30){
  if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(limit)||limit<1||limit>100)throw Error('分页无效')
  const end=offset+limit
  return {items:items.slice(offset,end),next:end<items.length?end:null}
}
export function visibleAssets(assets:readonly Asset[],privateIds:ReadonlySet<number>,allow:(asset:Asset)=>boolean,offset=0,limit=30){
  return page(assets.filter(a=>!a.hidden&&!privateIds.has(a.id)&&allow(a)===true)
    .map(({id,name,width,height,kind})=>({id,name,width,height,kind})),offset,limit)
}
export type AnnotationChange={id:number;append?:string;rows?:Attribution[]}
export type AnnotationState={notes:Record<string,string>;people:ImageCharacters}
// Functional batch. Persistence belongs to the document owner, using its existing queue.
export function prepareAnnotations(state:AnnotationState,assets:readonly Asset[],privateIds:ReadonlySet<number>,changes:AnnotationChange[],
    target:DocumentTarget,current:DocumentTarget,grant:Grant){
  requireTarget(target,current,'edit',grant)
  if(!changes.length||changes.length>100)throw Error('批次大小无效')
  const lookup=new Map(assets.map(a=>[a.id,a]))
  const access=(id:number,permission:Permission)=>{
    const a=lookup.get(id)
    if(!a||a.kind!=='image'||a.hidden||privateIds.has(a.id)||grant('asset/'+id,permission)!==true)throw Error('图片不可用')
    return a
  }
  const staged=[],seen=new Set<number>()
  let notes=state.notes
  for(const change of changes){
    const {id,append,rows}=change
    const asset=access(id,'edit')
    if(seen.has(id)||(!rows&&append===undefined))throw Error('需要每张图片的明确变更')
    seen.add(id)
    if(append!==undefined){
      const next=readAssetNote(notes,asset)+append
      if(typeof append!=='string'||next.length>8000)throw Error('随记内容超限')
      notes=updateAssetNote(notes,id,next)
    }
    if(rows){
      for(const row of rows)for(const ref of row.referenceIds??[])access(ref,'read')
      staged.push({id,rows:structuredClone(rows)})
    }
  }
  const people=changeCharacters(state.people,staged).next
  return {next:{notes,people},undo:state}
}

export type CutOperation=
 | {kind:'split';id:string;time:number}
 | {kind:'remove';id:string;ripple:boolean}
 | {kind:'set';id:string;path:'x'|'y'|'rotation'|'scaleX'|'scaleY'|'volume'|'opacity'|'pan';local:number;value:number}

export function localCut(documentId:string,session:CutSession,grant:Grant){
  const target=()=>({documentId,revision:session.revision})
  let undoRevision=-1
  function inspect(offset=0,limit=30){
    const token=target()
    requireTarget(token,token,'read',grant)
    const p=session.read(),s=p.sequences.find(x=>x.id===p.active)!
    return {...token,sequenceId:s.id,width:s.width,height:s.height,fps:s.fps,
      clips:page(s.clips.map(c=>({id:c.id,kind:c.kind,start:c.start,duration:c.duration,track:c.track,properties:Object.keys(c.keys)})),offset,limit)}
  }
  function apply(token:DocumentTarget,commands:CutOperation[]){
    requireTarget(token,target(),'edit',grant)
    if(!commands.length||commands.length>100)throw Error('批次大小无效')
    const operations=commands.map((op):Edit=>{
      if(typeof op.id!=='string'||!op.id)throw Error('缺少目标')
      if(op.kind==='set'){
        if(!['x','y','rotation','scaleX','scaleY','opacity','volume','pan'].includes(op.path)||
           !Number.isFinite(op.local)||!Number.isFinite(op.value))throw Error('不可用的属性')
        return editClip(op.id,(clip,s)=>{
          if(s.tracks[clip.track].locked||op.local<0||op.local>clip.duration)throw Error('轨道锁定或时间越界')
          return setValue(clip,op.path,op.local,op.value)
        })
      }
      return editSequence(s=>{
        if(!s.clips.some(c=>c.id===op.id)&&!s.subtitles.some(c=>c.id===op.id))throw Error('目标不存在')
        if(op.kind==='split'&&Number.isFinite(op.time))return splitSelection(s,[op.id],op.time).seq
        if(op.kind==='remove'&&typeof op.ripple==='boolean')return removeSelection(s,[op.id],op.ripple).seq
        throw Error('未知剪辑命令')
      })
    })
    session.apply(operations,{revision:token.revision})
    if(token.revision!==session.revision)undoRevision=session.revision
    return target()
  }
  function undo(token:DocumentTarget){
    requireTarget(token,target(),'edit',grant)
    if(undoRevision!==session.revision||!session.canUndo)throw Error('本次操作已失效')
    undoRevision=-1
    session.undo()
    return target()
  }
  return {inspect,apply,undo}
}
export function localJob<T>(run:(signal:AbortSignal,progress:(percent:number)=>void)=>Promise<T>){
  const controller=new AbortController()
  let state='running',percent=0
  const result=Promise.resolve().then(()=>{
    controller.signal.throwIfAborted()
    return run(controller.signal,n=>{if(state==='running'&&Number.isFinite(n))percent=Math.max(percent,Math.min(99,n))})
  }).then(value=>{
    controller.signal.throwIfAborted()
    state='done';percent=100
    return value
  }).catch((e:unknown)=>{state=controller.signal.aborted?'cancelled':'failed';throw e})
  return {result,status:()=>({state,percent}),cancel:()=>{
    if(state!=='running')return false
    state='cancelling';controller.abort();return true
  }}
}
