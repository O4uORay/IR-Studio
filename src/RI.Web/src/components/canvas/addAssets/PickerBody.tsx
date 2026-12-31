import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { ArrowUp, ChevronLeft, ChevronRight, Clock, Download, FolderOpen, HardDrive,
  Image as Pictures, Monitor, RefreshCw, Search } from 'lucide-react'
import { useAddText } from '../AddAssetsShared'
import { PickerItems } from './PickerItems'
import { PickerViewTools, type ViewProps } from './PickerViewTools'
import { IMPORT_PAGE_SIZE, type Entry } from '../../../utils/importSelection'
import type { useDirectory } from './useDirectory'
import type { useMixedPlan } from './useMixedPlan'

type Navigation=ReturnType<typeof useDirectory>
type Plan=ReturnType<typeof useMixedPlan>
const locations = {
  drive:[HardDrive,''], desktop:[Monitor,'桌面'], pictures:[Pictures,'图片文件夹'], downloads:[Download,'下载'], recent:[Clock,'最近']
} as const
const filters=[['all','全部'],['folder','文件夹'],['image','图片'],['video','视频'],['audio','音频']] as const
const reasons={
  root:'不能直接添加整个磁盘',recent:'最近使用仅供浏览',empty:'没有可添加的素材',
  denied:'无权访问',changed:'目录已更改，请刷新',loading:'正在读取目录…',counting:'统计中…'
} as const

export function why(reason:Navigation['reason']){
  return reason?reasons[reason]:''
}

export function PickerBody({browser,plan,scroll,view,onViewChange}:ViewProps&{
  browser:Navigation;plan:Plan;scroll:RefObject<{key:string;list:number;grid:number}>
}){
  const t=useAddText()
  const {page,reason,location,update}=browser
  const [history,setHistory]=useState(false)
  const grid=useRef<HTMLDivElement>(null)
  const crumbs=page?.ancestors??[]
  const dir=crumbs.at(-1)
  const go=(id:string)=>{
    if(plan.implicit && location.id!==id)plan.clear()
    setHistory(false)
    browser.go(id)
  }
  useLayoutEffect(()=>{
    const node=grid.current
    if(!node || !page)return
    const key=JSON.stringify(location)
    if(scroll.current.key!==key)scroll.current={key,list:0,grid:0}
    node.scrollTop=scroll.current[view]
    return ()=>{scroll.current[view]=node.scrollTop}
  },[location,page,scroll,view])
  useEffect(()=>{
    if(!history)return
    const dismiss=(e:KeyboardEvent)=>{
      if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();setHistory(false)}
    }
    window.addEventListener('keydown',dismiss,true)
    return ()=>window.removeEventListener('keydown',dismiss,true)
  },[history])

  const root=(entry:Entry)=>{
    const [Icon,title]=locations[entry.role??'drive']
    return <button type="button" key={entry.id} data-picker-root={entry.role}
      aria-current={entry.id===location.id||crumbs.some(c=>c.id===entry.id)?'location':undefined} disabled={entry.disabled} title={entry.path||entry.name}
      onClick={()=>go(entry.id)}>
      <Icon size={16}/><span>{title?t(title):entry.name}</span>
    </button>
  }
  const pathPart=(entry:Entry)=><button type="button" key={entry.id} title={entry.path} onClick={()=>go(entry.id)}>{entry.name}</button>
  return <div className="ir-pick-body" onClick={e=>{if(!(e.target as Element).closest('.ir-pick-path'))setHistory(false)}}>
    <nav className="ir-pick-sidebar">
      <h3>{t('常用位置')}</h3>
      {browser.roots.filter(x=>x.role!=='drive').map(root)}
      <h3>{t('本地磁盘')}</h3>
      {browser.roots.filter(x=>x.role==='drive').map(root)}
    </nav>
    <main className="ir-pick-list">
      <div className="ir-pick-tools">
        <button type="button" data-picker-up className="ir-aa-icon" aria-label={t('返回上级')} title={t('返回上级')}
          disabled={!dir} onClick={()=>dir&&go(dir.id)}><ArrowUp size={17}/></button>
        <div className="ir-pick-path">
          {crumbs.length>2 && <>
            <button type="button" aria-label={t('上级目录')} aria-expanded={history} onClick={()=>setHistory(v=>!v)}>…</button>
            {history&&<div className="ir-pick-parents" data-picker-parents onKeyDown={e=>{
              if(e.key==='Escape'){e.stopPropagation();setHistory(false)}
            }}>{crumbs.slice(0,-2).map(pathPart)}</div>}
          </>}
          {crumbs.slice(-2).map(pathPart)}
          <strong title={page?.path}>{page?.name}</strong>
        </div>
        <label className="ir-pick-search"><Search size={14}/>
          <input aria-label={t('搜索当前目录')} placeholder={t('搜索当前目录')} maxLength={256}
            value={browser.search} onChange={e=>browser.setSearch(e.target.value)}/></label>
        <div className="ir-pick-filters">
          {filters.map(([key,label])=><button type="button" key={key} aria-pressed={location.filter===key}
            onClick={()=>update({filter:key})}>{t(label)}</button>)}
        </div>
        <PickerViewTools view={view} onViewChange={onViewChange} order={location} update={update}/>
        <button type="button" className="ir-aa-icon" title={t('刷新')} aria-label={t('刷新')}
          onClick={()=>{browser.refresh();plan.invalidate()}}><RefreshCw size={15}/></button>
      </div>
      <PickerItems key={JSON.stringify(location)} browser={browser} plan={plan} go={go} view={view} container={grid}>
        <div className="ir-pick-empty" role="status"><FolderOpen size={31}/>
          {reason==='denied'||reason==='changed'||reason==='loading'?t(why(reason))
            :location.query||location.filter!=='all'?t('没有匹配项'):t('目录为空')}
        </div>
      </PickerItems>
      {page&&(location.offset>0||page.hasMore)&&<div className="ir-pick-pages">
        <button className="ir-aa-icon" disabled={!location.offset} aria-label={t('上一页')}
          onClick={()=>update({offset:location.offset-IMPORT_PAGE_SIZE})}><ChevronLeft size={15}/></button>
        <span>{location.offset/IMPORT_PAGE_SIZE+1}</span>
        <button className="ir-aa-icon" disabled={!page.hasMore} aria-label={t('下一页')}
          onClick={()=>update({offset:location.offset+IMPORT_PAGE_SIZE})}><ChevronRight size={15}/></button>
      </div>}
    </main>
  </div>
}
