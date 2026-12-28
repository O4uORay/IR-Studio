import {useEffect,useState} from 'react'
import {CalendarDays,WandSparkles,X} from 'lucide-react'
import {invoke} from '../bridge'
import {tr as ui,useInterfaceLanguage,inEnglish,acceptHostLanguage} from '../utils/uiLanguage'
import type {NotebookNote} from '../utils/notebookModel'
import {dateKey,type Entry} from '../journal/calendar'
import {createEntry} from '../journal/entryTools'
import {JournalEditor} from '../journal/JournalEditor'
import {QuickAdd} from '../journal/QuickAdd'
import {create,DateFields} from './WidgetManager'
import type {Card,Kind} from './data'
import type {SheetLibrary} from './sheetHost'
import {fontStack} from '../utils/fontRender'
import {mistFill,type widgetPalette} from './mellow'
import './sheet.css'

type Snapshot={customColor?:boolean;editing?:Entry;language:'en'|'zh';skin:ReturnType<typeof widgetPalette>;kind:Kind|'event';day:string;clock?:Card;entries:Entry[];notes:NotebookNote[]}
const close=()=>void invoke('sheetClose')
const noop=()=>{}
function ClockForm({info}:{info:Snapshot}){
  const [draft,set]=useState(()=>info.clock??create(info.kind==='anniversary'?'anniversary':'countdown'))
  const [busy,wait]=useState(false),[error,warn]=useState(false)
  const patch=(p:Partial<Card>)=>set(old=>({...old,...p}))
  async function save(){
    if(busy)return
    wait(true)
    try{await invoke('sheetClock',{item:draft});close()}catch{warn(true);wait(false)}
  }
  return <div className="jr-backdrop cs-nb-workspace"><section className="jr-editor dw">
    <header><CalendarDays size={16}/><strong>{draft.kind==='anniversary'?ui('纪念日'):ui('倒计时')}</strong>
      <button onClick={close} disabled={busy}><X size={17}/></button></header>
    <fieldset className="dw-form" disabled={busy}><label>{ui('显示名称')}<input maxLength={100} value={draft.title} onChange={e=>patch({title:e.target.value})}/></label>
      <DateFields draft={draft} patch={patch} entries={info.entries}/>
    </fieldset>
    {error&&<div role="alert">{ui('请检查日期和时间')}</div>}
    <footer><button onClick={close} disabled={busy}>{ui('取消')}</button>
      <button className="jr-primary" disabled={busy} onClick={save}>{ui('保存')}</button></footer>
  </section></div>
}

function Capture({info}:{info:Snapshot}){
  const [quick,choose]=useState(()=>!info.editing&&!info.day&&localStorage.getItem('ir.sheet.mode')!=='manual')
  const [entry]=useState(()=>{
    if(info.editing)return info.editing
    const day=info.day||dateKey(),draft=createEntry(day,'event')
    return info.day?{...draft,day,lead:-1,quietStart:true}:{...draft,lead:0}
  })
  const [library,load]=useState<SheetLibrary>()
  const source={imageAssets:library?.imageAssets??[],folders:library?.folders??[],subfolders:library?.subfolders??[],
    categoryAlbums:library?.categoryAlbums??[],assetNotes:library?.assetNotes,recentAssetPaths:new Set(library?.recentAssetPaths),
    onPreviewAsset:noop,onShowToast:noop}
  function swap(value:boolean){
    if(document.querySelector('.jr-editor fieldset:disabled,.qp-recording'))return
    choose(value);localStorage.setItem('ir.sheet.mode',value?'quick':'manual')
  }
  const tabs=!info.editing&&<nav className="sheet-tabs">
    <button type="button" aria-pressed={quick} onClick={()=>swap(true)}><WandSparkles size={16}/>{ui('快速记录')}</button>
    <button type="button" aria-pressed={!quick} onClick={()=>swap(false)}><CalendarDays size={16}/>{ui('手动创建')}</button>
  </nav>
  return <>
    <QuickAdd entries={info.entries} go={close} toast={noop} desktop={{tabs,active:quick,day:info.day,close,save:rows=>invoke('sheetPlan',{rows})}}/>
    <JournalEditor item={{entry,origin:info.day||entry.day,continued:false}} source={source} notes={info.notes}
      assets={new Map(source.imageAssets.map(a=>[a.id,a]))} close={close}
      desktop={{tabs,active:!quick,commit:(changes,remove)=>invoke('sheetEntry',{changes,remove}),loadImages:async()=>{
        if(!library)load(await invoke<SheetLibrary>('sheetAssets'))
      }}}/>
  </>
}

export function WidgetSheet(){
  useInterfaceLanguage()
  const [info,show]=useState<Snapshot>()
  const [failed,fail]=useState(false)
  useEffect(()=>{
    const root=document.documentElement
    root.classList.add('widget-sheet')
    let live=true
    void invoke<Snapshot>('sheetOpen').then(data=>{
      if(!live)return
      if((data.language==='en')!==inEnglish())acceptHostLanguage(data.language)
      const p=data.skin
      root.dataset.theme=p.night?'dark':'light'
      root.dataset.sheetTone=p.night?'dark':'light'
      root.dataset.sheetSkin=data.customColor?'custom':p.skin
      root.style.colorScheme=root.dataset.sheetTone
      root.style.setProperty('--font-ui',fontStack(p.font))
      root.dataset.sheet=data.editing?'edit':data.kind
      for(const [key,value] of Object.entries({paper:p.paper,ink:p.ink,soft:p.soft,accent:p.accent,radius:p.radius+'px'}))
        root.style.setProperty('--sheet-'+key,value)
      root.style.setProperty('--sheet-wash',mistFill(p.mist,p.paper,p.surface))
      show(data)
    }).catch(()=>fail(true))
    return ()=>{live=false}
  },[])
  useEffect(()=>{
    if(!info&&!failed)return
    let previous=0
    const resize=()=>{
      const el=document.querySelector<HTMLElement>('.jr-editor')
      const body=el?.querySelector('fieldset')
      if(!el||!body)return
      const height=Math.ceil(el.offsetHeight-body.clientHeight+body.scrollHeight+2)
      const aim=Math.max(320,Math.min(720,height+2))
      if(Math.abs(aim-previous)>1){previous=aim;void invoke('sheetHeight',{height:aim})}
    }
    let frame=0
    const measure=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(resize)}
    const observer=new MutationObserver(measure)
    observer.observe(document.body,{childList:true,subtree:true,attributes:true})
    resize()
    let reveal=requestAnimationFrame(()=>{reveal=requestAnimationFrame(()=>{resize();void invoke('sheetReady')})})
    return ()=>{observer.disconnect();cancelAnimationFrame(frame);cancelAnimationFrame(reveal)}
  },[info,failed])
  if(failed)return <button onClick={close}>{ui('日志读取失败，原记录已保留')} · {ui('关闭')}</button>
  if(!info)return <div>{ui('正在读取…')}</div>
  return info.kind==='event'?<Capture info={info}/>:<ClockForm info={info}/>
}
if(location.pathname==='/widget-sheet.html')window.chrome?.webview?.addEventListener('message',e=>{
  if(e.data?.event==='sheetCancel'){
    if(document.querySelector('.jr-editor[data-journal-dirty=true]'))window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))
    else close()
  }
})
