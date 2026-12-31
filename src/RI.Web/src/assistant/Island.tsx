import {AssistantMarkdown} from './AssistantMarkdown'
import {logos} from './AccountLogos'
import {useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type PointerEvent as ReactPointerEvent} from 'react'
import {createPortal} from 'react-dom'
import {AssistantRuntimeProvider, ThreadPrimitive, useAuiState, useExternalStoreRuntime, type ThreadMessageLike} from '@assistant-ui/react'
import {
  ArrowUp, Bot, ChartNoAxesColumn, Disc3, FilePenLine, ListMusic, Check, ChevronDown, Images, LoaderCircle, Minus, MousePointer2,
  UserRound, Music2, Plus, ScanSearch, Search, Settings2, Sparkles, Square, SquarePen, Tag, Undo2, X,
} from 'lucide-react'
import { tr as localLabel, useInterfaceLanguage} from '../utils/uiLanguage'
import {localCommandName, ask, clearChat, dismissError, getSettings, runTool, stopChat, useAssistant} from './gateway'
import {providerName} from './AccountControls'
import './island.css'

let shown=false
const observers=new Set<()=>void>()
function show(value:boolean){
  shown=value
  observers.forEach(fn=>fn())
}
const subscribe=(fn:()=>void)=>{observers.add(fn);return()=>{observers.delete(fn)}}
const useOpen=()=>useSyncExternalStore(subscribe,()=>shown,()=>false)
export const openAssistant=()=>show(true)
const settings=()=>{
  show(false)
  window.dispatchEvent(new Event('ir-assistant-settings'))
}
const useLabels=()=>{
  const en=useInterfaceLanguage()==='en'
  return (zh:string,english:string)=>en?english:localLabel(zh)
}

export function AssistantTrigger({beforeOpen}:{beforeOpen:()=>void}){
  const label=useLabels()
  const open=useOpen()
  const {busy,drafts,activity,settings,localAccess}=useAssistant()
  const config=settings??localAccess
  const title=label('IR 助手','IR Assistant')+(config?.enabled?' · '+(activity??label('MCP 服务已开启','MCP enabled')):'')+(drafts.length?' · '+drafts.length+label(' 个待确认',' pending'):'')
  return <button type="button" data-ai-toggle className={'cs-icon-btn ir-ai-trigger'+(open?' active':'')}
    aria-label={title} title={title} aria-expanded={open} onClick={e=>{
      e.stopPropagation()
      if(!open)beforeOpen()
      show(!open)
    }}>
    {busy?<LoaderCircle className="ir-ai-pulse" size={16}/>:<Bot size={16}/>}
    {drafts.length>0?<i/>:config?.enabled&&<i className="ir-mcp-on"/>}
  </button>
}

// The panel is mounted beside the gallery, never inside the draggable toolbar.
// Follow its transformed screen position while moving, without idle polling.
function usePlacement(){
  const ref=useRef<HTMLElement>(null)
  const offset=useRef<{x:number;y:number}|undefined>(undefined)
  const drag=useRef<{id:number;x:number;y:number}|null>(null)
  const measure=useRef(()=>{})
  useLayoutEffect(()=>{
    const node=ref.current!
    let frame=0
    const place=()=>{
      const trigger=document.querySelector('[data-ai-toggle]')
      const bar=trigger?.closest('.cs-floating-bar')
      const rect=bar?.classList.contains('collapsed')?null:trigger?.getBoundingClientRect()
      const w=Math.min(424,innerWidth-24)
      const above=(rect?.top??0)-58,below=innerHeight-(rect?.bottom??0)-31
      const up=above>below
      const available=offset.current||!rect?innerHeight-64:Math.max(310,above,below)
      const h=Math.min(514,innerHeight-64,available)
      const x=offset.current?.x??(rect?rect.left+rect.width/2-w/2:innerWidth-w-20)
      const y=offset.current?.y??(rect?(up?rect.top-h-15:rect.bottom+15):61)
      node.style.width=w+'px'
      node.style.height=h+'px'
      node.style.left=Math.round(Math.max(12,Math.min(x,innerWidth-w-12)))+'px'
      node.style.top=Math.round(Math.max(43,Math.min(y,innerHeight-h-15)))+'px'
      node.style.transformOrigin=up?'bottom center':'top center'
    }
    const redraw=()=>{if(!frame)frame=requestAnimationFrame(()=>{frame=0;place()})}
    const mutations=new MutationObserver(redraw)
    const resize=new ResizeObserver(redraw)
    const bar=document.querySelector('.cs-floating-bar')
    if(bar){
      mutations.observe(bar,{attributes:true,attributeFilter:['style','class']})
      resize.observe(bar)
      if(bar.parentElement)resize.observe(bar.parentElement)
    }
    measure.current=place
    place()
    window.addEventListener('resize',redraw)
    window.addEventListener('transitionend',redraw)
    return ()=>{
      cancelAnimationFrame(frame)
      mutations.disconnect()
      resize.disconnect()
      window.removeEventListener('resize',redraw)
      window.removeEventListener('transitionend',redraw)
    }
  },[])
  const handle={
    onPointerDown(e:ReactPointerEvent<HTMLElement>){
      if(e.button!==0||!e.isPrimary||(e.target as Element).closest('button'))return
      e.preventDefault()
      e.currentTarget.setPointerCapture(e.pointerId)
      const r=ref.current!.getBoundingClientRect()
      drag.current={id:e.pointerId,x:e.clientX-r.left,y:e.clientY-r.top}
    },
    onPointerMove(e:ReactPointerEvent<HTMLElement>){
      if(drag.current?.id!==e.pointerId)return
      offset.current={x:e.clientX-drag.current.x,y:e.clientY-drag.current.y}
      measure.current()
    },
    onLostPointerCapture(){drag.current=null},
    onDoubleClick(e:React.MouseEvent<HTMLElement>){
      if((e.target as Element).closest('button'))return
      offset.current=undefined
      measure.current()
    },
  }
  return {ref,handle}
}

// Model text stays text. Only trusted gateway drafts may render action buttons.
function ChatLine(){
  const user=useAuiState(s=>s.message.role==='user')
  const content=useAuiState(s=>s.message.content)
  const text=content.flatMap(v=>v.type==='text'?[v.text]:[]).join('')
  if(!text)return null
  return <div className="ir-ai-line" data-ai-message={user?'user':'assistant'}>
    {!user&&<Sparkles size={14}/>}{user?<div>{text}</div>:<AssistantMarkdown text={text}/>}
  </div>
}
const renderers={UserMessage:ChatLine,AssistantMessage:ChatLine}

function Transcript({messages,busy}:{messages:ReturnType<typeof useAssistant>['messages'];busy:boolean}){
  const rows=useMemo<ThreadMessageLike[]>(()=>messages.map((m,i)=>({
    id:'ir-'+i,role:m.role,content:m.content,
  })),[messages])
  const runtime=useExternalStoreRuntime({
    isRunning:busy,messages:rows,convertMessage:(m:ThreadMessageLike)=>m,
    onNew:async m=>ask(m.content.flatMap(p=>p.type==='text'?[p.text]:[]).join('')),
    onCancel:async()=>stopChat(),
  })
  return <AssistantRuntimeProvider runtime={runtime}>
    <ThreadPrimitive.Messages components={renderers}/>
  </AssistantRuntimeProvider>
}

type PanelProps={value:string;setValue:(v:string)=>void}
function Panel({value,setValue}:PanelProps){
  const {ref,handle}=usePlacement()
  const {messages,drafts,error,busy,canUndo,settings:options,activity,signingIn}=useAssistant()
  const [menu,setMenu]=useState(false)
  const [working,work]=useState(false)
  const [notice,note]=useState('')
  const [problem,fail]=useState('')
  const input=useRef<HTMLTextAreaElement>(null),log=useRef<HTMLDivElement>(null)
  const append=useRef(true)
  const label=useLabels()
  const remote=!!options&&options.provider!=='local'
  const provider=providerName(options,useInterfaceLanguage()==='en')
  const model=options?.models.find(item=>item.slug===options.activeModel)
  const name=model?.displayName||options?.activeModel||label('自动选择','Automatic')
  const heading=remote&&options?.provider!=='custom'&&name?provider+' · '+name:provider
  const active=busy||working||signingIn
  const welcome=!messages.length&&!drafts.length&&!active
  const scope=options?.scope==='visible'?label('可见素材','Visible media'):label('当前选择','Selection')
  useEffect(()=>{
    void getSettings().catch(e=>fail(e.message))
    input.current?.focus()
  },[])
  useLayoutEffect(()=>{
    const area=input.current!
    area.style.height='auto'
    area.style.height=Math.min(92,Math.max(42,area.scrollHeight))+'px'
  },[value])
  useEffect(()=>{
    const elem=log.current!
    const follow=()=>{if(append.current)elem.scrollTop=elem.scrollHeight}
    const observer=new ResizeObserver(follow)
    observer.observe(elem.firstElementChild!)
    follow()
    return()=>observer.disconnect()
  },[])
  const close=()=>{
    show(false)
    document.querySelector<HTMLButtonElement>('[data-ai-toggle]')?.focus()
  }
  function reset(){
    if(active)return
    clearChat();dismissError();fail('');note('');setMenu(false);setValue('')
    input.current?.focus()
  }
  async function send(text:string){
    if(active||!text.trim())return
    append.current=true
    setMenu(false);fail('');dismissError();note('')
    if(text===value)setValue('')
    const message=text.trim()
    try{await ask(!remote&&!message.startsWith('/')?'/'+localCommandName('搜索')+' '+message:message)}
    catch(e){fail(e instanceof Error?e.message:String(e))}
  }
  async function execute(name:'ir_apply'|'ir_dismiss'|'ir_undo',draftId?:string){
    if(active)return
    work(true);setMenu(false);note('');fail('');dismissError()
    try{
      const res=await runTool(name,draftId?{draftId}:{})
      note(res?.summary||label('操作完成','Done'))
    }catch(e){fail(e instanceof Error?e.message:String(e))}
    finally{work(false)}
  }
  const shortcuts=[
    {icon:ChartNoAxesColumn,title:label('素材统计','Media summary'),cmd:'统计'},
    {icon:MousePointer2,title:label('查看选中','View selection'),cmd:'选中'},
    {icon:ScanSearch,title:label('无标签素材','Untagged items'),cmd:'无标签'},
    {icon:Images,title:label('查看相册','View albums'),cmd:'相册'},
    {icon:Search,title:label('搜索素材','Search'),cmd:'搜索',input:true},
    {icon:Tag,title:label('追加标签','Append tag'),cmd:'标签',input:true,organize:true},
    {icon:Plus,title:label('加入相册','Add to album'),cmd:'整理',input:true,organize:true},
    {icon:FilePenLine,title:label('追加备注','Append note'),cmd:'备注',input:true,organize:true},
    {icon:ListMusic,title:label('归入音乐','Add to music'),cmd:'音乐',organize:true},
    {icon:Disc3,title:label('按专辑整理','Group by album'),cmd:'专辑',organize:true},
    {icon:Music2,title:label('按歌手整理','Group by artist'),cmd:'歌手',organize:true},
  ]
  const actions=(all:boolean)=><div className="ir-ai-shortcuts">
    {shortcuts.slice(0,all?shortcuts.length:4).map(({cmd,title,icon:Icon,input:fill,organize})=>
      <button type="button" key={cmd} data-ai-command={cmd} disabled={active} onClick={()=>{
        setMenu(false)
        if(organize&&!options?.allowDrafts){note(label('在设置中开启「整理草稿」后，选中素材即可整理。','Enable drafts in settings, then select items to organize.'));return}
        if(fill){setValue('/'+localCommandName(cmd)+' ');input.current?.focus()}
        else void send('/'+localCommandName(cmd))
      }}><Icon size={15}/>{title}</button>)}
  </div>
  const pending=label('整理草稿','Draft')
  const config=label('AI 与 MCP 设置','AI & MCP settings')
  const hide=label('收起助手','Minimize')
  const clear=label('清空本次对话','Clear conversation')
  return createPortal(<section ref={ref} data-no-drag data-ai-panel className="ir-ai-panel" role="dialog"
    aria-label={label('IR 助手','IR Assistant')} onClick={e=>e.stopPropagation()}
    onPointerDown={e=>e.stopPropagation()}
    onKeyDown={e=>{
      e.stopPropagation()
      if(e.key==='Escape'&&!e.nativeEvent.isComposing){
        e.preventDefault()
        if(menu)setMenu(false)
        else close()
      }
    }}>
    <header {...handle} title={label('拖动面板，双击标题回到工具栏','Drag to move, double-click to dock')}>
      {options?.activeAccount&&Object.hasOwn(logos,options.activeAccount)?
        <div className="ir-account-icon"><img src={logos[options.activeAccount as keyof typeof logos]} alt="" draggable={false}/></div>:
        <div className="ir-ai-mark"><Sparkles size={17}/></div>}
      <div className="ir-ai-heading"><strong>{label('IR 助手','IR Assistant')}</strong>
        <button type="button" data-ai-active-provider title={heading+' · '+config} onClick={settings}>
          <span>{heading}</span><ChevronDown size={12}/></button></div>
      <button data-ai-clear aria-label={clear} title={clear} onClick={reset} disabled={active}><SquarePen size={15}/></button>
      <button data-ai-prefs aria-label={config} title={config} onClick={settings}><Settings2 size={16}/></button>
      <button data-ai-collapse aria-label={hide} title={hide} onClick={close}><Minus size={16}/></button>
    </header>
    {signingIn&&!welcome&&<div className="ir-mcp-activity"><span>{label('等待登录…','Waiting for sign-in…')}</span><button type="button" onClick={settings}>{label('查看','View')}</button></div>}
    {options?.enabled&&<div className="ir-mcp-activity" data-ai-activity>
      <span>{activity??label('MCP 已开启，等待本机请求','MCP enabled · waiting for calls')}</span>
      <button type="button" onClick={settings}>{label('管理','Manage')}</button>
    </div>}
    <div className="ir-ai-log" ref={log} role="log" onScroll={e=>{
      const v=e.currentTarget
      append.current=v.scrollTop-v.scrollHeight+v.clientHeight>=-36
    }}>
      <div className="ir-ai-sheet">
        {welcome&&<div className="ir-ai-welcome">
          <h3>{label('从哪里开始？','Where shall we start?')}</h3>
          <p>{signingIn?label('授权进行中，请返回设置查看进度。','Check settings to continue signing in.'):remote?
            label('直接发消息与助手对话，也可以使用下方的本地指令。','Ask a question or use the local actions below.'):
            label('本地查询无需登录。登录后可在这里直接对话。','Search locally without an account. Sign in to chat here.')}</p>
          {actions(false)}
          {(!remote||signingIn)&&<button className="ir-ai-connect" data-ai-connect onClick={settings}>
            <UserRound size={14}/>{signingIn?label('查看登录进度','Check sign-in'):label('登录账号','Sign in')}
          </button>}
        </div>}
        <Transcript messages={messages} busy={busy}/>
        {busy&&<div className="ir-ai-wait"><LoaderCircle size={13} className="ir-ai-pulse"/>{label('正在处理…','Working…')}</div>}
        {drafts.map(d=><article key={d.draftId} className="ir-ai-draft" data-ai-draft>
          <header><Check size={14}/>{pending} · {d.source==='mcp'?'MCP':d.source==='chat'?label('模型','Model'):label('本地','Local')}<span>{d.count} {label('项','items')}</span></header>
          <strong>{d.title}</strong><p>{d.summary}</p>
          {d.samples.length>0&&<ul>{d.samples.slice(0,5).map((sample,i)=><li key={i}>{sample}</li>)}</ul>}
          {d.samples.length>5&&<details><summary>{label('查看其余素材','Show remaining items')} · {d.samples.length-5}</summary>
            <ul>{d.samples.slice(5).map((sample,i)=><li key={i}>{sample}</li>)}</ul></details>}
          <footer>
            <button data-ai-dismiss disabled={active} onClick={()=>void execute('ir_dismiss',d.draftId)}>{label('取消','Cancel')}</button>
            <button data-ai-apply className="ir-ai-primary" disabled={active} onClick={()=>void execute('ir_apply',d.draftId)}>{label('确认应用','Apply')}</button>
          </footer>
        </article>)}
      </div>
    </div>
    {drafts.length>0&&!welcome&&<button className="ir-ai-jump" onClick={()=>{append.current=true;log.current!.scrollTop=log.current!.scrollHeight}}>
      {drafts.length} {label('份待确认','pending')}<ChevronDown size={12}/></button>}
    {(error||problem||notice)&&<div className="ir-ai-notice" role={error||problem?'alert':'status'}>
      <span>{problem||error||notice}</span><button aria-label={label('关闭提示','Dismiss')} onClick={()=>{dismissError();fail('');note('')}}><X size={13}/></button>
    </div>}
    <div className="ir-ai-foot">
      {menu&&<div className="ir-ai-menu"><strong>{label('本地指令','Local actions')}</strong>
        <p>{label('整理只针对选中项，确认后才会写入。','Organize selected items. Review changes before applying.')}</p>
        {actions(true)}
      </div>}
      <div className="ir-ai-composer">
        <textarea ref={input} data-ai-input rows={2} maxLength={8000}
          aria-label={label('发送消息','Message')} value={value}
          onFocus={()=>setMenu(false)} onChange={e=>setValue(e.target.value)}
          placeholder={remote?label('输入消息，或用 / 调用本地指令','Message, or / for local actions'):label('输入素材关键词，或选择本地指令','Search media or choose a local action')}
          onKeyDown={e=>{
            if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing&&e.keyCode!==229){
              e.preventDefault();void send(value)
            }
          }}/>
        <div className="ir-ai-actions">
          <button className="ir-ai-tools" aria-expanded={menu} data-ai-actions onClick={()=>setMenu(!menu)} title={label('本地指令','Local actions')} aria-label={label('本地指令','Local actions')}>
            {menu?<X size={16}/>:<Plus size={17}/>}</button>
          <button className="ir-ai-scope" onClick={settings} title={config}><MousePointer2 size={12}/>{scope}</button>
          {canUndo&&<button data-ai-undo disabled={active} onClick={()=>void execute('ir_undo')}><Undo2 size={13}/>{label('撤销','Undo')}</button>}
          {busy?<button className="ir-ai-primary" aria-label={label('停止生成','Stop')} data-ai-stop onClick={stopChat}><Square size={12} fill="currentColor"/></button>:
          <button data-ai-send className="ir-ai-primary" aria-label={label('发送','Send')} disabled={active||!value.trim()} onClick={()=>void send(value)}><ArrowUp size={17}/></button>}
        </div>
      </div>
      <small>{value.trimStart().startsWith('/')||!remote?label('本地指令在本机执行','Local actions run on this device'):options?.allowChatTools?label('消息和授权素材信息将发给模型','Messages and scoped library data go to the model'):label('普通对话 · 消息将发给模型','Messages go to the model')}</small>
    </div>
  </section>,document.body)
}

export function AssistantHost({blocked}:{blocked:boolean}){
  useEffect(()=>()=>show(false),[])
  const open=useOpen()
  const [value,setValue]=useState('')
  if(!open||blocked)return null
  return <Panel value={value} setValue={setValue}/>
}

