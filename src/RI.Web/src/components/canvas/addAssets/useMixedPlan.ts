import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { invoke } from '../../../bridge'
import type { Preview } from '../ImportReview'
import { addText } from '../AddAssetsShared'
import {
  changeChoice, countSelected, emptyChoice, knownSelectionCount, mixedSources,
  planExclusions, replaceOmissions, type Entry, type MixedChoice
} from '../../../utils/importSelection'

type Prepared=Preview & {keys:string[]}
export type MixedCommit=Pick<Preview,'id'|'recursive'> & {direct?:ReturnType<typeof mixedSources>}
export type Commit=(request:MixedCommit,excluded:Set<number>,session:string)=>Promise<boolean>
type Job={id:string;cancelled:boolean}
const discard=(id:string)=>void invoke('discardPreview',{id}).catch(()=>{})

export function useMixedPlan(session:string,onCommit:Commit){
  const [choice,setChoice]=useState(()=>emptyChoice())
  const [implicit,setImplicit]=useState(false)
  const [preview,setPreview]=useState<Prepared>()
  const [filter,setFilter]=useState('all')
  const [review,setReview]=useState(false)
  const [scanning,setScanning]=useState(false)
  const [paging,setPaging]=useState(false)
  const [committing,setCommitting]=useState(false)
  const [error,setError]=useState('')
  const busy=useRef(false)
  const task=useRef<Job|null>(null)
  const queue=useRef<Promise<void>>(Promise.resolve())
  const request=useRef(0)
  const selected=useMemo(()=>Array.from(choice.sources.values()),[choice.sources])
  const excluded=useMemo(()=>planExclusions(preview?.keys??[],choice.omitted),[preview?.keys,choice.omitted])
  const count=preview?countSelected(preview.eligible,excluded):knownSelectionCount(choice)

  const cancelScan=useCallback(()=>{
    const job=task.current
    if(!job)return
    task.current=null
    job.cancelled=true
    void invoke('cancelFolderImport',{id:job.id}).catch(()=>{})
  },[])
  useEffect(()=>()=>{cancelScan();request.current++},[cancelScan])
  useEffect(()=>{
    if(!preview)return
    const id=preview.id
    return ()=>{if(!busy.current)discard(id)}
  },[preview?.id])

  const invalidate=useCallback(()=>{
    request.current++
    setPaging(false);setPreview(undefined);setFilter('all');setError('')
  },[])
  const back=useCallback(()=>{
    if(task.current){
      cancelScan()
      setScanning(false)
      invalidate()
    }
    request.current++
    setPaging(false)
    setReview(false)
  },[cancelScan,invalidate])

  // Only an explicit preview action, or changing the scope inside that
  // review, reaches this function. Checkbox and folder navigation never do.
  function scan(next:MixedChoice,current:boolean,resumeId?:string){
    const job={id:crypto.randomUUID(),cancelled:false}
    task.current=job
    setReview(false);setScanning(true);setError('')
    // The host has one scan slot. Let a cancelled scan drain before a retry.
    queue.current=queue.current.then(async()=>{
      if(job.cancelled)return
      try{
        const value=await invoke<Prepared|null>('previewMixed',{
          id:job.id,session,ids:[...next.sources.keys()],recursive:next.recursive,current,resumeId
        })
        if(job.cancelled){if(value)discard(job.id);return}
        if(!value||value.id!==job.id||!Array.isArray(value.keys))throw Error('expired')
        setPreview(value);setFilter('all');setReview(true)
      }catch{
        if(!job.cancelled){
          setPreview(undefined)
          setError(addText(resumeId?'预览已失效，请重新选择':'扫描失败，请重试'))
        }
      }finally{
        if(task.current===job){task.current=null;setScanning(false)}
      }
    })
  }

  async function submit(next=choice,current=implicit){
    if(busy.current||task.current||paging||!next.sources.size||(preview&&!count))return
    busy.current=true
    setCommitting(true)
    const payload=preview??{id:crypto.randomUUID(),recursive:next.recursive,direct:mixedSources(next,current)}
    try{
      await queue.current
      if(await onCommit(payload,excluded,session))return
    }catch{ /* Revalidate the scope before retrying a consumed plan. */ }
    busy.current=false
    setCommitting(false);setReview(false);setPreview(undefined)
    setError(addText(preview?'预览已失效，请重新选择':'扫描失败，请重试'))
  }

  function change(next:MixedChoice,current:boolean){
    if(busy.current||task.current)return
    setChoice(next);setImplicit(current);setError('')
    // A file covered by a folder can be omitted without changing the
    // underlying source set. In that case its validated plan is still usable.
    if(next.recursive===choice.recursive&&next.sources.size===choice.sources.size&&
       selected.every(row=>next.sources.has(row.id)))return
    invalidate()
    if(review){
      if(next.sources.size)scan(next,current)
      else setReview(false)
    }
  }
  function undoFolderClick(previous:MixedChoice,implicit:boolean){
    change(implicit?emptyChoice(previous.recursive):previous,false)
  }
  function select(rows:Entry[],action:Parameters<typeof changeChoice>[2]){
    change(changeChoice(choice,rows,action),false)
  }
  function clear(){change(emptyChoice(choice.recursive),false)}
  function setRecursive(value:boolean){change({...choice,recursive:value},implicit)}

  function open(action:'preview'|'confirm',here?:Entry){
    if(busy.current||task.current||paging||(!selected.length&&!here))return
    const next=selected.length?choice:changeChoice(choice,[here!],'select')
    const current=!selected.length||implicit
    if(!selected.length){setImplicit(true);setChoice(next)}
    if(action==='confirm')void submit(next,current)
    else scan(next,current,preview?.id)
  }

  async function page(kind:string,offset=0,recursive=choice.recursive){
    if(!preview||busy.current||task.current)return
    if(recursive!==choice.recursive){setRecursive(recursive);return}
    const seq=++request.current
    setPaging(true)
    try{
      const value=await invoke<Preview>('previewPage',{id:preview.id,offset,recursive,filter:kind})
      if(request.current===seq){
        setPreview({...value,keys:preview.keys})
        setFilter(kind)
      }
    }catch{
      if(request.current===seq){
        setReview(false);setPreview(undefined);setError(addText('预览已失效，请重新选择'))
      }
    }finally{if(request.current===seq)setPaging(false)}
  }
  function onExcluded(ids:Set<number>){
    if(preview)setChoice(old=>({...old,omitted:replaceOmissions(old.omitted,preview.keys,ids)}))
  }
  return {choice,implicit,selected,preview,excluded,count,filter,review,paging,committing,error,
    scanning,select,undoFolderClick,clear,setRecursive,open,submit:()=>void submit(),page,onExcluded,back,invalidate}
}
