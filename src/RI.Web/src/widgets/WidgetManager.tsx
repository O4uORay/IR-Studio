import {useEffect,useState} from 'react'
import {createPortal} from 'react-dom'
import type {SheetLibrary} from './sheetHost'
import {SkinSettings,SkinPreview} from './SkinSettings'
import {IslandSettings} from './island/IslandSettings'
import {Pill,ArrowLeft,CalendarDays,CalendarHeart,Clock3,Eye,EyeOff,Hourglass,LayoutGrid,ListChecks,LockOpen,NotebookPen,Pin,Plus,Settings2,Trash2,X} from 'lucide-react'
import {useInterfaceLanguage,tr as ui} from '../utils/uiLanguage'
import {addDays,dateKey,isDay} from '../journal/calendar'
import {mountJournal,useJournal} from '../journal/journalStore'
import {defaults,kinds,type Card,type Kind,type Layout} from './data'
import './widgets.css'

const icons={island:Pill,month:CalendarDays,agenda:Clock3,todo:ListChecks,notes:NotebookPen,anniversary:CalendarHeart,countdown:Hourglass}
const names=()=>({island:ui('灵动岛'),month:ui('月历'),agenda:ui('今日日程'),todo:ui('待办清单'),notes:ui('随手记'),anniversary:ui('纪念日'),countdown:ui('倒计时')})
const hints=()=>({island:ui('我的一天 · 时钟、音乐和提醒'),month:ui('按日期查看日志'),agenda:ui('日程和定时待办'),todo:ui('添加、勾选和修改'),notes:ui('直接在桌面写笔记'),anniversary:ui('记录相聚的日子'),countdown:ui('距离目标还有多久')})
export function create(kind:Kind):Card{
  const day=kind==='countdown'?addDays(dateKey(),7):dateKey()
  return {kind,skin:'irMellow',id:'',title:'',date:day+'T09:00',annual:false,top:kind==='island',visible:true,opacity:95,mode:'free',x:0,y:0,w:0,h:0,
    ...(kind==='island'?{island:defaults}:{})}
}
type Props={mellow:import('./mellow').MellowGradientConfig;library:()=>SheetLibrary;dark:boolean;layout:Layout;selected?:string;close:()=>void;request:(op:string,data?:Record<string,unknown>)=>Promise<Layout>}
type DateProps={draft:Card;patch:(value:Partial<Card>)=>void;entries:ReturnType<typeof useJournal>['entries']}
function DateSource({draft,patch,entries}:DateProps){
  const list=entries.filter(e=>e.kind==='event'&&(e.repeat==='once'||e.repeat==='yearly'))
  return <label>{ui('日期来源')}
    <select data-date-source value={draft.sourceId??''} onChange={e=>patch({sourceId:e.target.value,date:draft.date.length===16?draft.date:create(draft.kind).date})}>
      <option value="">{ui('手动设置')}</option>
      {draft.sourceId&&!list.some(e=>e.id===draft.sourceId)&&<option value={draft.sourceId}>{ui('关联内容不可用')}</option>}
      {list.map(e=><option key={e.id} value={e.id}>{e.title} · {e.day}</option>)}
    </select>
  </label>
}
export function DateFields({draft,patch,entries}:DateProps){
  return <>
          <DateSource draft={draft} patch={patch} entries={entries}/>
          {draft.sourceId&&<small>{ui('跟随原日程更新，支持单次和每年重复的日程。')}</small>}
          {!draft.sourceId&&<div className="dw-date">
            <label>{ui('日期')}<input aria-label={ui('日期')} type="date" min="1000-01-01" max="9999-12-31" value={draft.date.slice(0,10)}
              onChange={e=>patch({date:e.target.value+'T'+(draft.date.split('T')[1]||'09:00')})}/></label>
            {draft.kind==='countdown'&&<label>{ui('时间')}<input type="time" value={draft.date.split('T')[1]??''} onChange={e=>patch({date:draft.date.split('T')[0]+'T'+e.target.value})}/></label>}
            <label className="dw-check"><input type="checkbox" checked={draft.annual} onChange={e=>patch({annual:e.target.checked})}/>{ui('每年重复')}</label>
          </div>}
  </>
}
export function WidgetManager({mellow,library,dark,layout,selected,close,request}:Props){
  useInterfaceLanguage()
  const [draft,edit]=useState<Card|undefined>(()=>layout.items.find(w=>w.id===selected))
  const [matchSkin,match]=useState(false)
  const [confirm,ask]=useState(false)
  const [busy,saving]=useState(false)
  const [error,warn]=useState('')
  const titles=names(),tips=hints()
  const live=layout.items.find(c=>c.id===draft?.id)
  useEffect(()=>{
    if(live)edit(old=>old&&old.id===live.id?{...old,mode:live.mode}:old)
  },[live?.mode])
  function back(){match(false);edit(undefined);ask(false);warn('')}
  useEffect(()=>{
    function key(e:KeyboardEvent){
      if(e.key==='Escape'&&!e.isComposing&&!document.querySelector('.fp-pop,.cs-nb-picker-overlay,.cs-nb-picker-modal')){
        e.stopImmediatePropagation()
        if(!busy){if(confirm)ask(false);else if(draft)back();else close()}
      }
    }
    window.addEventListener('keydown',key,true)
    return ()=>window.removeEventListener('keydown',key,true)
  })
  async function run(op:string,data:Record<string,unknown>={},leave=false){
    if(busy)return
    saving(true);warn('')
    try{
      const result=await request(op,data)
      if(result.failed)throw Error()
      if(leave)back()
    }catch(e){warn(e instanceof Error&&e.message.includes('WIDGET_DRAFT')?ui('请先保存或取消桌面组件中的编辑'):ui('操作失败，请检查本地存储或系统设置'))}
    finally{saving(false)}
  }
  const patch=(p:Partial<Card>)=>{if(draft)edit({...draft,...p})}
  const dated=draft?.kind==='countdown'||draft?.kind==='anniversary'
  const {entries}=useJournal()
  useEffect(()=>dated?mountJournal():undefined,[dated])
  const invalid=dated&&!draft.sourceId&&(!isDay(draft.date.slice(0,10))||!/^\d\d:\d\d$/.test(draft.date.slice(11)))
  const allHidden=layout.hidden||!layout.items.some(i=>i.visible)
  return createPortal(<div className="jr-backdrop cs-nb-workspace">
    <section className="jr-editor dw" role="dialog" aria-modal="true" aria-label={ui('桌面小组件')} data-widget-manager>
      <header>{draft?<button onClick={back} aria-label={ui('返回')}><ArrowLeft size={17}/></button>:<LayoutGrid size={18}/>}
        <strong>{draft?titles[draft.kind]:ui('桌面小组件')}</strong>
        <button aria-label={ui('关闭')} onClick={close}><X size={17}/></button>
      </header>
      {layout.failed?<p role="alert">{ui('无法读取组件布局，原配置已保留')}</p>:
      <fieldset disabled={busy}>
        {draft?<div className="dw-form">
          <SkinPreview mellow={mellow} item={draft} dark={dark} title={draft.kind==='island'?ui('我的一天'):titles[draft.kind]}/>
          <SkinSettings mellow={mellow} library={library} item={draft} dark={dark} patch={patch}/>
          {layout.items.some(c=>c.id!==draft.id)&&<label className="dw-check"><input type="checkbox" checked={matchSkin} onChange={e=>match(e.target.checked)}/>{ui('保存时将这套皮肤和明暗模式应用到所有组件')}</label>}
          {draft.kind==='island'?<IslandSettings item={draft} patch={patch}/>:<label>{ui('显示名称')}<input placeholder={titles[draft.kind]} value={draft.title} maxLength={100} onChange={e=>patch({title:e.target.value})}/></label>}
          {dated&&<DateFields draft={draft} patch={patch} entries={entries}/>}
          <label>{ui('背景不透明度')} · {draft.opacity}%
            <input type="range" min={draft.kind==="island"?55:15} max="100" value={draft.opacity} onChange={e=>patch({opacity:Number(e.target.value)})}/>
          </label>
          <label>{ui('操作方式')}
            <select value={draft.mode} onChange={e=>patch({mode:e.target.value as Card['mode']})}>
              <option value="free">{draft.kind==='island'?ui('自由移动'):ui('自由移动和缩放')}</option>
              <option value="locked">{draft.kind==='island'?ui('锁定位置，按钮以外穿透'):ui('锁定布局，仍可操作')}</option>
              {draft.kind!=='island'&&<option value="pass">{ui('完全穿透鼠标')}</option>}
            </select>
          </label>
          {draft.mode==='pass'&&<small>{ui('可在此处或右键托盘图标，选择「解锁所有组件」。')}</small>}
          <label className="dw-check"><input type="checkbox" checked={draft.top} onChange={e=>patch({top:e.target.checked})}/>{ui('保持置顶')}</label>
          {draft.id&&<div className="dw-controls">
            <button onClick={()=>void run('reset',{id:draft.id})}>{ui('重置尺寸和位置')}</button>
            <button className="jr-danger" onClick={()=>ask(true)}><Trash2 size={14}/>{ui('移除组件')}</button>
          </div>}
        </div>:<>
          <h3>{ui('添加到桌面')}</h3>
          <div className="dw-choices">{kinds.filter(k=>k!=="island"||!layout.items.some(i=>i.kind===k)).map(k=>{
            const Icon=icons[k]
            return <button data-kind={k} key={k} onClick={()=>edit(create(k))}>
              <Icon size={22} strokeWidth={1.7}/><span><strong>{titles[k]}</strong><small>{tips[k]}</small></span><Plus size={15}/>
            </button>
          })}</div>
          {!!layout.items.length&&<>
            <div className="dw-controls"><h3>{ui('我的组件')} · {layout.items.length}</h3>
              <button onClick={()=>void run(allHidden?'showAll':'hideAll')}>{allHidden?<Eye size={14}/>:<EyeOff size={14}/>}{allHidden?ui('显示全部'):ui('隐藏全部')}</button>
              <button onClick={()=>void run('unlock')}><LockOpen size={14}/>{ui('解锁所有组件')}</button>
            </div>
            {layout.items.map(w=>{
              const Icon=icons[w.kind]
              return <div key={w.id} className="dw-item" data-widget-id={w.id}>
                <Icon size={16}/><strong>{w.title||titles[w.kind]}</strong>
                {w.top&&<Pin size={13}/>}
                <small>{w.mode==='free'?ui('自由'):w.mode==='locked'?ui('已锁定'):ui('穿透')}</small>
                <button aria-label={w.visible&&!layout.hidden?ui('隐藏'):ui('显示')} onClick={()=>void run('set',{item:{...w,visible:layout.hidden||!w.visible}})}>
                  {w.visible&&!layout.hidden?<Eye size={16}/>:<EyeOff size={16}/>}</button>
                <button aria-label={ui('设置')} onClick={()=>edit(w)}><Settings2 size={16}/></button>
              </div>
            })}
          </>}
          <div className="dw-prefs">
            <label className="dw-check"><input type="checkbox" checked={layout.keep} onChange={e=>void run('keep',{value:e.target.checked})}/>{ui('关闭主窗口后保留组件，IR 留在托盘')}</label>
            <label className="dw-check"><input type="checkbox" checked={layout.startup} onChange={e=>void run('startup',{value:e.target.checked})}/>{ui('登录 Windows 时启动 IR Studio')}</label>
            <small>{ui('拖动标题移动，拖动边缘调整大小。组件可能在桌面显示笔记或日程，请留意隐私。')}</small>
          </div>
        </>}
      </fieldset>}
      {error&&<div role="alert">{error}</div>}
      {draft&&<footer>
        {confirm?<><span>{ui('仅移除组件，保留笔记和日程。')}</span><button onClick={()=>ask(false)}>{ui('取消')}</button>
          <button disabled={busy} className="jr-danger" onClick={()=>void run('remove',{id:draft.id},true)}>{ui('确认移除')}</button></>:
        <><button onClick={back}>{ui('取消')}</button>
          <button disabled={busy||invalid} className="jr-primary" onClick={()=>void run(draft.id?'set':'add',{item:draft,matchSkin},true)}>
            {draft.id?ui('保存修改'):ui('添加到桌面')}</button></>}
      </footer>}
    </section>
  </div>,document.body)
}
