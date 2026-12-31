import { useEffect, useState } from 'react'
import { invoke } from '../../../bridge'
import { quickDirectoryReason, type Entry, type PickerOrder, type DirectoryPage } from '../../../utils/importSelection'

type Start={roots:Entry[];initialId:string}
type Stats={id:string;count?:number;title?:string;artist?:string;hasArtwork?:boolean;durationSec?:number;covers?:string[];denied?:boolean;hasChildren?:boolean}

const initial={id:'',filter:'all',query:'',offset:0,sort:'name',descending:false,revision:0} satisfies PickerOrder & Record<string,unknown>
type Location=Omit<typeof initial,keyof PickerOrder>&PickerOrder

// The bridge resolves only issued IDs. A completed request may belong to a
// directory that has already been left; never allow it to replace the new view.
function read<T>(session:string,method:string,args:Record<string,unknown>,accept:(value:T)=>void,fail:()=>void){
  let alive=true
  let done=false
  const requestId=crypto.randomUUID()
  void invoke<T>(method,{session,requestId,...args}).then(value=>{
    done=true
    if(alive)accept(value)
  },()=>{
    done=true
    if(alive)fail()
  })
  return ()=>{
    alive=false
    if(!done)void invoke('pickerCancel',{session,requestId}).catch(()=>{})
  }
}

export function useDirectory(session:string,recursive:boolean,paused:boolean){
  const [roots,setRoots]=useState<Entry[]>([])
  const [location,setLocation]=useState<Location>(initial)
  const [page,setPage]=useState<DirectoryPage>()
  const [counts,setCounts]=useState<Map<string,Stats>>(new Map())
  const [failure,setFailure]=useState(false)

  const [search,setSearch]=useState('')

  useEffect(()=>{
    let alive=true
    void invoke<Start>('pickerStart',{session}).then(start=>{
      if(!alive)return
      setRoots(start.roots)
      setLocation({...initial,id:start.initialId})
    },()=>{if(alive)setFailure(true)})
    return ()=>{
      alive=false
      void invoke('pickerEnd',{session}).catch(()=>{})
    }
  },[session])

  useEffect(()=>{
    if(!location.id||paused)return
    setFailure(false)
    setPage(undefined)
    setCounts(new Map())
    return read<DirectoryPage>(session,'pickerPage',{
      dirId:location.id,filter:location.filter,query:location.query,
      sort:location.sort,descending:location.descending,offset:location.offset
    },setPage,()=>setFailure(true))
  },[location,session,paused])

  useEffect(()=>{
    if(!page||paused)return
    const ids=page.entries.filter(row=>row.kind!=='image'&&!row.disabled).map(row=>row.id)
    if(!ids.length)return
    return read<{items:Stats[]}>(session,'pickerStats',{ids},
      value=>setCounts(new Map(value.items.map(row=>[row.id,row]))),()=>{})
  },[page,session,paused])

  useEffect(()=>{
    const query=search.trim()
    if(query===location.query)return
    const timer=window.setTimeout(()=>setLocation(prev=>({...prev,query,offset:0})),160)
    return ()=>window.clearTimeout(timer)
  },[search,location.query])

  const go=(id:string)=>{
    // Clicking the highlighted location twice is a no-op. Keep its hit
    // targets in the DOM and let the explicit refresh action reload it.
    if(id===location.id && !failure && !location.offset && !search && location.filter==='all')return
    setSearch('')
    setLocation({...initial,id,sort:location.sort,descending:location.descending,revision:location.revision+1})
  }
  const update=(delta:Partial<Pick<Location,'sort'|'descending'|'filter'|'offset'>>)=>
    setLocation(old=>({...old,offset:0,...delta}))
  const active=page?.id===location.id?page:undefined
  const reason=failure?'changed':quickDirectoryReason(active,recursive)
  return {roots,page:active,counts,reason,location,search,setSearch,go,update,
    refresh:()=>setLocation(old=>({...old,revision:old.revision+1}))}
}
