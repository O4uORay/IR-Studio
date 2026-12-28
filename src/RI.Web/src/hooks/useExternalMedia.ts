import {mediaDirectory,normalizePath as keyOf} from '../utils/normalizePath'
import {useCallback,useEffect,useState,type Dispatch,type SetStateAction} from 'react'
import type {ViewerInitPayload} from '../components/StandaloneViewerApp'
import type {AssetDetail} from '../types'
import {invoke,sendViewerAction} from '../bridge'
import {buildVideoEpisodeQueue,compareNaturalNames} from '../utils/videoEpisodeQueue'
import {tr as ui} from '../utils/uiLanguage'

type DirectoryListing={
  list:AssetDetail[]
  positions:Map<string,number>
  episodeQueue?:ViewerInitPayload['episodeQueue']
}
let listing:{key:string;when:number;result:Promise<DirectoryListing>}|undefined
function readFolder(initial:ViewerInitPayload){
  const {path,kind}=initial.asset
  const root=mediaDirectory(path)
  const key=[root,kind,initial.directoryVersion].join('|')
  if(listing?.key===key&&Date.now()-listing.when<60000)return listing.result
  const result=invoke<AssetDetail[]>('externalSiblings',{path})
    .then(items=>{
      const episodeQueue=kind==='video'?buildVideoEpisodeQueue(items,initial.asset).items:undefined
      if(!episodeQueue)items.sort((a,b)=>compareNaturalNames(a.name,b.name))
      const positions=new Map<string,number>()
      const ordered=episodeQueue??items
      ordered.forEach((item,index)=>positions.set(keyOf(item.path),index))
      const list=episodeQueue?new Array<AssetDetail>(ordered.length):items
      if(episodeQueue){
        for(const item of [...items,initial.asset])list[positions.get(keyOf(item.path))!]=item
      }
      return {list,episodeQueue,positions}
    })
  listing={key,when:Date.now(),result}
  result.catch(()=>{if(listing?.result===result)listing=undefined})
  return result
}
if(typeof window!=='undefined')window.addEventListener('ir-release-viewer',()=>{listing=undefined})

export function useExternalMedia(initial:ViewerInitPayload,
  setPayload:Dispatch<SetStateAction<ViewerInitPayload|undefined>>,setToast:(value:string)=>void){
  const [siblings,update]=useState<AssetDetail[]>([])
  const [position,setPosition]=useState(-1)
  const [version,reload]=useState(0)
  const refresh=useCallback(()=>{listing=undefined;reload(i=>i+1)},[])
  useEffect(()=>{
    if(!initial.external||initial.browseFolder===false)return
    const current=initial.asset
    let live=true
    void readFolder(initial).then(({list,positions,episodeQueue})=>{
      if(!live)return
      update(list)
      const pos=positions.get(keyOf(current.path))??-1
      setPosition(pos)
      setPayload(old=>old&&{...old,episodeQueue,hasPrev:pos>0,hasNext:pos>=0&&pos<list.length-1})
    }).catch(()=>{})
    return ()=>{live=false}
  },[initial,version,setPayload])
  const jumpLocal=useCallback((path:string)=>{
    void invoke('openLocalMedia',{path}).catch(()=>{refresh();setToast(ui('无法打开素材'))})
  },[refresh,setToast])
  const navigateLocal=useCallback((delta:number)=>{
    if(!initial.external){void sendViewerAction('navigate',{delta});return}
    if(position>=0&&siblings[position+delta])jumpLocal(siblings[position+delta].path)
  },[initial,position,siblings,jumpLocal])
  return {jumpLocal,navigateLocal,siblings,position,refresh}
}
