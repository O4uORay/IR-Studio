import {useEffect, useMemo, useRef, useState} from 'react'
import {invoke} from '../bridge'
import {tr} from '../utils/uiLanguage'
import {visibleInterval} from '../utils/surfaceActivity'
import {
  applyCopies, canShow, firstKind, groupLimit, omit, pageCount, selectionPaths, toggle,
  type Group, type Kind, type Mode, type Options, type Photo, type Review,
  type Selection, type Summary
} from './reviewModel'

type Progress = { done:number; total:number }
export type Overlay='review'|'discard'|'resetIgnored'|null
function problem(error:unknown){
  const code=String(error)
  if(code.includes('DEDUPE_KEEP_ONE'))return tr('每组至少保留一张，请取消部分勾选。')
  if(code.includes('DEDUPE_STALE'))return tr('素材或复核清单已变化，请重新扫描。')
  return tr('无法完成操作，请重新扫描。')
}

// Never use a response for a previous revision, group, or review page.
export function usePage<T>(method:string, args:Record<string,unknown>|null){
  const key=args?JSON.stringify(args):''
  const [result,set]=useState<{key:string; value?:T; error?:string}>()
  useEffect(()=>{
    if(!key){set(undefined);return}
    let live=true
    invoke<T>(method,JSON.parse(key)).then(value=>{
      if(live)set({key,value})
    },error=>{if(live)set({key,error:problem(error)})})
    return ()=>{live=false}
  },[key,method])
  return result?.key===key?result:undefined
}

export function useDedupe(props:Options){
  const {seed,assets,excluded}=props
  const [request,scan]=useState({mode:'standard' as Mode})
  const [summary,setSummary]=useState<Summary>()
  const [progress,report]=useState<Progress>({done:0,total:0})
  const [kind,setKind]=useState<Kind>('exact')
  const [offset,setOffset]=useState(0)
  const [current,setCurrent]=useState(0)
  const [error,setError]=useState('')
  const [notice,notify]=useState('')
  const [overlay,setOverlay]=useState<Overlay>(null)
  const [picked,pick]=useState<Selection>(new Map())
  const [busy,setBusy]=useState(false)
  const running=useRef(false)
  const live=useRef(false)
  const latestExcluded=useRef(excluded)
  latestExcluded.current=excluded
  const revision=summary?.revision
  const pages=pageCount(summary?.[kind]??0,groupLimit)
  const page=Math.min(offset,pages-1)
  const groupPage=usePage<Group[]>('dedupeGroups',summary?.[kind]?{revision,kind,offset:page*groupLimit,limit:groupLimit}:null)
  const groups=groupPage?.value
  const group=groups?.[current]??groups?.[0]
  const ids=useMemo(()=>[...picked.keys()],[picked])
  const readOnly=seed!==0

  useEffect(()=>{
    if(!notice)return
    const timer=window.setTimeout(()=>notify(''),4200)
    return ()=>window.clearTimeout(timer)
  },[notice])

  function clear(){pick(new Map());notify('')}
  function switchKind(next:Kind){
    setKind(next);setOffset(0);setCurrent(0);notify('')
  }
  function start(mode=request.mode){
    if(running.current||picked.size)return
    setSummary(undefined);setError('');notify('');setOverlay(null)
    scan({mode})
  }
  useEffect(()=>{
    live.current=true
    let alive=true,waiting=false
    let stop:undefined|(()=>void)
    // Defer one microtask so StrictMode's setup/cleanup cannot start two scans.
    queueMicrotask(async()=>{
      if(!alive)return
      report({done:0,total:0})
      stop=visibleInterval(async()=>{
        if(waiting||!alive)return
        waiting=true
        try{const p=await invoke<Progress>('dedupeProgress');if(alive)report(p)}
        catch{ /* The scan, not the optional progress read, reports failures. */ }
        finally{waiting=false}
      },250)
      try{
        const data=await invoke<Summary>('dedupeRun',{seed,mode:request.mode,excluded:[...latestExcluded.current]})
        if(alive){switchKind(firstKind(data));setSummary(data)}
      }catch(e){if(alive)setError(problem(e))}
      finally{stop?.()}
    })
    return ()=>{
      live.current=alive=false
      stop?.()
      void invoke('dedupeCancel').catch(()=>{})
    }
  },[seed,request])

  // A user action may outlive its button. Serialize all write and selection
  // actions, and make the final confirmation the only path to dedupeTrash.
  async function run(job:()=>Promise<void>){
    if(running.current)return
    running.current=true;setBusy(true);notify('')
    try{await job()}
    catch(e){if(live.current){setOverlay(null);notify(problem(e))}}
    finally{running.current=false;if(live.current)setBusy(false)}
  }

  function update(next:Summary){
    setSummary(next)
    const tab=firstKind(next,kind)
    if(tab!==kind)switchKind(tab)
    else setOffset(Math.min(page,pageCount(next[kind],groupLimit)-1))
  }

  function selectCopies(target?:Group){
    if(readOnly||!summary)return
    void run(async()=>{
      const copies=await invoke<number[]>('dedupeSelect',{revision,kind,groupId:target?.id})
      pick(prev=>applyCopies(prev,kind,copies,target))
    })
  }
  function ignore(){
    if(!group||readOnly)return
    void run(async()=>{
      const groupId=group.id
      const copies=await invoke<number[]>('dedupeSelect',{revision,kind,groupId})
      const next=await invoke<Summary>('dedupeIgnore',{revision,groupId})
      pick(prev=>omit(prev,[group.keep.id,...copies]))
      update(next);notify(tr('已忽略本组'))
    })
  }
  function resetIgnored(){
    if(readOnly||picked.size)return
    void run(async()=>{
      await invoke('dedupeClearIgnored',{revision})
      setOverlay(null);setSummary(undefined);scan({mode:request.mode})
    })
  }
  function confirm(review:Review){
    if(readOnly||overlay!=='review'||!review.ticket||!ids.length||review.count!==ids.length)return
    void run(async()=>{
      const paths=selectionPaths(new Set(ids),assets,excluded)
      if(paths.size!==ids.length)throw Error('DEDUPE_STALE')
      const next=await invoke<Summary>('dedupeTrash',{revision,ids,ticket:review.ticket,confirmed:true,excluded:[...excluded]})
      setOverlay(null);pick(new Map());update(next)
      const refreshed=await props.onTrashed(paths).catch(()=>false)
      notify(tr('已将 {} 项素材移到回收站',ids.length)+
        (!refreshed?' · '+tr('图库刷新未完成，请手动刷新'):next.cacheFailures?' · '+tr('部分缩略图未能清理'):''))
    })
  }

  // The gallery remains authoritative if a context menu hid an asset.
  // Compare both visible members and selections on other pages.
  function prune(stale:number[]){
    if(!summary||error||!stale.length)return
    void run(async()=>{
      setOverlay(null)
      pick(prev=>omit(prev,stale))
      try{
        const next=await invoke<Summary>('dedupePrune',{revision,ids:stale})
        if(live.current)update(next)
      }catch(e){if(live.current)setError(problem(e))}
    })
  }
  useEffect(()=>{
    if(!summary||busy||error)return
    const missing=groups?.filter(g=>!canShow(g.keep,assets,excluded)).map(g=>g.keep.id)??[]
    if(ids.length){
      const left=new Set(ids)
      for(const asset of assets.values())if(!asset.hidden&&!excluded.has(asset.id))left.delete(asset.id)
      for(const id of left)missing.push(id)
    }
    if(missing.length)prune(missing)
  },[summary,groups,assets,excluded,busy,ids,error])

  function dismiss(){
    if(props.menuOpen)props.dismissMenu()
    else if(running.current)return
    else if(overlay)setOverlay(null)
    else if(picked.size)setOverlay('discard')
    else props.close()
  }

  return {summary,progress,kind,page,pages,groups,group,picked,ids,overlay,setOverlay,busy,notice,
    mode:request.mode,start,switchKind,dismiss,clear,ignore,selectCopies,confirm,resetIgnored,prune,
    error:error||groupPage?.error,readOnly,
    selectGroup:(index:number)=>{setCurrent(index);notify('')},
    go:(index:number)=>{setCurrent(0);setOffset(index);notify('')},
    check:(p:Photo)=>{if(!readOnly&&group&&!busy){pick(prev=>toggle(prev,group,p.id));notify('')}},
    unpick:(id:number)=>{if(picked.size===1)setOverlay(null);pick(prev=>omit(prev,[id]))}
  }
}
export type DedupeState=ReturnType<typeof useDedupe>
