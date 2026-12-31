import { startupIdle } from '../utils/startupIdle.ts'
import {useEffect,useMemo,useRef,useState,useSyncExternalStore} from 'react'
import {invoke} from '../bridge'
import {tr as ui,useInterfaceLanguage} from '../utils/uiLanguage'
import {notebookStore as notes} from '../utils/notebookStore'
import {DEFAULT_NOTEBOOK_CATEGORY_ID} from '../utils/notebookModel'
import {flushHostUiSettings,hostSettingsAvailable,safeGetJson,safeSetJson} from '../utils/safeStorage'
import {openJournal,openShelf} from '../utils/bookshelfStore'
import {setIsland} from './island/islandMusic'
import {islandDay} from './island/islandDay'
import {completeEvent,mountJournal,useJournal} from '../journal/journalStore'
import {publicNotes} from '../journal/entryTools'
import {agendaCard,calendarCard,clockTarget,widgetRows,empty,type Layout,type Card} from './data'
import {respond,type SheetLibrary} from './sheetHost'
import {islandPanel} from './island/islandPanel'
import {widgetPalette,type MellowGradientConfig} from './mellow'
import {WidgetManager} from './WidgetManager'

type Payload={key:string;command:string;minutes:number;id:string;kind:string;day:string;note:string;todo:string;text:string;previous:string;done:boolean;step:number}
type Message={action:string;data:Payload}
const send=<T,>(op:string,args:Record<string,unknown>={})=>invoke<T>('desktopWidgets',{op,...args})

export function manageWidgets(){
  window.dispatchEvent(new CustomEvent('ir-widgets',{detail:{action:'manage',data:{}}}))
}

function editNote(p:Payload){
  if(!hostSettingsAvailable())throw Error()
  const available=publicNotes(notes.getSnapshot().state.notes)
  const n=available.find(n=>n.id===p.note)
  if(p.note&&!n)throw Error()
  if(p.kind==='notes'){
    if(n){
      if(n.content!==p.previous)throw Error()
      notes.updateNote(n.id,{content:p.text})
    }else notes.createNote(DEFAULT_NOTEBOOK_CATEGORY_ID,{content:p.text,open:false})
  }else if(p.kind==='todo'){
    if(n){
      if(n.todos.find(t=>t.id===p.todo)?.text!==p.previous)throw Error()
      notes.updateTodo(n.id,p.todo,{text:p.text})
    }else{
      const saved=safeGetJson('ir.widget.inbox',{id:''})
      const id=available.find(n=>n.id===saved.id)?.id??notes.createNote(DEFAULT_NOTEBOOK_CATEGORY_ID,{title:ui('桌面待办'),open:false})
      safeSetJson('ir.widget.inbox',{id})
      if(!notes.addTodo(id,p.text))throw Error()
    }
  }else throw Error()
}
type IslandPage={id:string;kind:string;step:number;day?:string}
function WidgetFeed({cards,pages,dark,revision,page,all,mellow}:{mellow:MellowGradientConfig;page?:IslandPage;all:Card[];cards:Card[];pages:Record<string,number>;dark:boolean;revision:number}){
  const lang=useInterfaceLanguage()
  const {state,activeAlerts,isRinging}=useSyncExternalStore(notes.subscribe,notes.getSnapshot)
  const journal=useJournal()
  const island=cards.find(i=>i.kind==='island')
  const needJournal=!!island||cards.some(i=>i.kind==='month'||i.kind==='agenda'||i.sourceId)
  const duck=!!(island?.island?.duck&&isRinging&&activeAlerts.length)
  useEffect(()=>{if(island)void send('audioDuck',{duck}).catch(()=>{})},[duck,island])
  const [motion,setMotion]=useState(1)
  const [fontRevision,updateFont]=useState(0)
  useEffect(()=>{
    const refresh=()=>updateFont(v=>v+1)
    window.addEventListener('ir-interface-font',refresh)
    return ()=>window.removeEventListener('ir-interface-font',refresh)
  },[])
  useEffect(()=>{
    setIsland(!!island,!!island?.island?.duck)
    if(!island)return
    const root=document.documentElement
    const update=()=>setMotion(root.dataset.motionOff==='true'?0:Number(getComputedStyle(root).getPropertyValue('--motion-scale').trim()||1))
    const observer=new MutationObserver(update)
    observer.observe(root,{attributes:true,attributeFilter:['style','data-motion-off']})
    update()
    return ()=>observer.disconnect()
  },[island])
  useEffect(()=>()=>setIsland(false),[])
  useEffect(()=>needJournal?mountJournal():undefined,[needJournal])
  useEffect(()=>{
    const t=setTimeout(()=>{
      const result:Record<string,unknown>={}
      const cache=new Map<string,object>()
      for(const card of cards){
        const {id,kind,sourceId}=card
        const step=kind==='month'?pages[id]??0:0
        const key=kind+step+":"+(sourceId??"")
        if(!cache.has(key)){
          const content=kind==='island'?islandDay(journal.entries,state.notes,journal.today,lang==='en',island?.island,activeAlerts,motion):
            sourceId?{linked:clockTarget(journal.entries.find(e=>e.id===sourceId),journal.today)}:
            kind==='month'?calendarCard(journal.entries,state.notes,journal.today,step,lang==='en'):
            kind==='agenda'?agendaCard(journal.entries,state.notes,journal.today,lang==='en'):
            kind==='todo'||kind==='notes'?{rows:widgetRows(state.notes,kind)}:{}
          cache.set(key,{...content,english:lang==='en'})
        }
        const panel=kind==='island'&&page?.id===id&&page.kind!=='home'
          ?islandPanel(page,all,journal.entries,state.notes,journal.today,pages[id]??0,lang==='en'):undefined
        result[id]={...cache.get(key),palette:widgetPalette(card,dark,mellow),panel}
      }
      void send('feed',{cards:result}).catch(()=>{})
    },page&&page.kind!=='home'?16:90)
    return ()=>clearTimeout(t)
  },[cards,state.notes,lang,journal.entries,journal.today,pages,dark,revision,activeAlerts,motion,island,page,all,mellow,fontRevision])
  return null
}

export function WidgetRuntime({navigate,toast,dark,library,mellow}:{mellow:MellowGradientConfig;library:()=>SheetLibrary;navigate:()=>void;toast:(msg:string)=>void;dark:boolean}){
  const [layout,set]=useState<Layout>(empty)
  const [panel,manage]=useState<{id?:string}>()
  const [page,browse]=useState<IslandPage>()
  const [pages,turn]=useState<Record<string,number>>({})
  const [revision,refresh]=useState(0)
  const route=useRef(navigate)
  route.current=navigate
  const sheet=useRef({layout,dark,library,mellow})
  sheet.current={layout,dark,library,mellow}
  const failure=()=>toast(ui('小组件更新失败，请检查本地存储'))
  async function request(op:string,patch:Record<string,unknown>={}){
    const result=await send<Layout>(op,patch)
    // An unavailable optional host must not replace a valid layout with null.
    if (!Array.isArray(result?.items)) throw Error(ui('小组件更新失败，请检查本地存储'))
    set(result)
    return result
  }
  useEffect(()=>{
    const restore = startupIdle.defer(() => {
      void request('get').catch(()=>set({...empty,failed:true}))
    })
    const handle=(event:Event)=>{
      const {action,data:p}=(event as CustomEvent<Message>).detail
      if(action==='sheet'){
        const ctx=sheet.current
        void respond(p as unknown as Parameters<typeof respond>[0],ctx.layout,ctx.dark,ctx.library,ctx.mellow).catch(failure)
        return
      }
      if(action==='state'){set(p as unknown as Layout);return}
      if(action==='error'){failure();return}
      if(action==='draft'){toast(ui('请先保存或取消桌面组件中的编辑'));return}
      if(action==='islandPage'){browse(p);return}
      if(action==='month'){
        turn(old=>({...old,[p.id]:p.step?Math.max(-1200,Math.min(1200,(old[p.id]??0)+p.step)):0}))
        return
      }
      if(action==='complete'){
        void completeEvent(p.id,p.day,p.done).then(()=>p.done?send('islandDone'):undefined).catch(()=>{failure();refresh(n=>n+1)})
        return
      }
      if(action==='alarm'){
        const a=notes.getSnapshot().activeAlerts.find(a=>a.alertKey===p.key)
        if(!a)return
        if(p.command==='done'&&a.journalDay){
          void completeEvent(a.noteId.slice(8),a.journalDay,true).then(()=>{notes.dismissAlarm(a.alertKey);void send('islandDone')}).catch(failure)
          return
        }
        if(p.command==='done'&&a.todoId){
          const n=publicNotes(notes.getSnapshot().state.notes).find(n=>n.id===a.noteId)
          if(n?.todos.some(t=>t.id===a.todoId&&!t.done))notes.toggleTodo(a.noteId,a.todoId)
          void flushHostUiSettings().catch(failure)
          void send('islandDone')
        }
        notes.dismissAlarm(a.alertKey,p.command==='later'?p.minutes:0)
        return
      }
      if(action==='write'){
        void Promise.resolve().then(()=>editNote(p)).then(()=>flushHostUiSettings()).then(
          ()=>send('saved',{id:p.id,ok:true}),
          ()=>{failure();return send('saved',{id:p.id,ok:false})}
        ).catch(failure)
        return
      }
      const note=p.note?publicNotes(notes.getSnapshot().state.notes).find(n=>n.id===p.note):null
      if(action==='toggle'){
        const item=note?.todos.find(t=>t.id===p.todo)
        if(item&&item.done!==p.done&&hostSettingsAvailable()){
          notes.toggleTodo(p.note,p.todo)
          if(p.done)void send("islandDone")
          void flushHostUiSettings().catch(failure)
        }else refresh(r=>r+1)
        return
      }
      if(document.querySelector('[data-journal-dirty="true"]')){toast(ui('请先保存或取消日志编辑'));return}
      if(action==='manage'){restore.run();manage({id:p.id});return}
      if(action==='note'&&note){
        openShelf(false);notes.openNote(p.note,{markRead:true});route.current()
      }else if(action==='day'||action==='quick'){
        openJournal(p.day,action==='quick');route.current()
      }
    }
    window.addEventListener('ir-widgets',handle)
    return ()=>{
      restore.cancel()
      window.removeEventListener('ir-widgets',handle)
    }
  },[])
  const active=useMemo(()=>layout.hidden?[]:layout.items.filter(i=>i.visible),[layout])
  return <>
    {active.length>0&&<WidgetFeed mellow={mellow} page={page} all={layout.items} cards={active} pages={pages} dark={dark} revision={revision}/>}
    {panel&&<WidgetManager mellow={mellow} library={library} dark={dark} layout={layout} selected={panel.id} close={()=>manage(undefined)} request={request}/>}
  </>
}
