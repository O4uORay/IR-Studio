import { startupIdle } from '../utils/startupIdle.ts'
import { tr as ui, inEnglish} from '../utils/uiLanguage.ts'
import {useSyncExternalStore} from 'react'
import {invoke} from '../bridge'

export type ClientId='codex'|'antigravity'|'claude'
type Provider=ClientId|'local'|'custom'
export type Settings={
  canReuse?:boolean; provider:Provider; activeModel:string; activeAccount:string; accountNotice:string; geminiAvailable:boolean
  accounts:{id:ClientId;label:string;linked?:boolean;manual?:boolean;available:boolean;connected:boolean;detail:string
    availabilityHint?:string;availabilityState?:'ready'|'invalid'|'missing'|'desktop'|'lost'}[]
  models:{slug:string;displayName:string}[]
  enabled:boolean; url:string; port:number; scope:'selection'|'visible'
  allowPreview:boolean; allowDrafts:boolean; allowChatTools:boolean
  model:string; baseUrl:string; hasKey:boolean; rememberHistory:boolean; warning?:string
}
export type Draft={source?:Source;draftId:string;title:string;summary:string;count:number;samples:string[]}
type Message={role:'user'|'assistant';content:string}
type State={localAccess?:Pick<Settings,'enabled'|'scope'>;signingIn:boolean;signingInId?:string;activity?:string;settings:Settings|null;drafts:Draft[];busy:boolean;messages:Message[];error:string;canUndo:boolean}
type Source='local'|'chat'|'mcp'
type Handler=(name:string,args:Record<string,any>,scope:Settings['scope'],source:Source)=>Promise<any>
let handle:Handler|undefined
let state:State={signingIn:false,settings:null,drafts:[],busy:false,messages:[],error:'',canUndo:false}
const listeners=new Set<()=>void>()
const subscribe=(fn:()=>void)=>{listeners.add(fn);return ()=>{listeners.delete(fn)}}
const read=()=>state
export const useAssistant=()=>useSyncExternalStore(subscribe,read)
function change(patch:Partial<State>){
  state={...state,...patch}
  listeners.forEach(fn=>fn())
}
const reason=(err:unknown)=>err instanceof Error?err.message:String(err)
export function dismissError(){change({error:''})}
export function dropGalleryDraft(id:string){
  if(state.drafts.some(d=>d.draftId===id))change({drafts:state.drafts.filter(d=>d.draftId!==id)})
}
let loaded:Promise<Settings>|undefined
export function getSettings():Promise<Settings>{
  if(state.settings)return Promise.resolve(state.settings)
  const active=generation
  return loaded??=invoke<Settings>('irAssistantSettings').then(settings=>{
    if(active!==generation)throw new Error('ASSISTANT_DISABLED')
    change({settings,error:settings.warning||''})
    if(settings.rememberHistory&&!state.messages.length){
      void invoke<Message[]>('irAssistantHistory').then(messages=>{
        if(state.settings===settings&&!state.messages.length&&messages.length)change({messages})
      }).catch(()=>change({error:ui('无法恢复上次对话')}))
    }
    return settings
  }).finally(()=>{if(active===generation)loaded=undefined})
}
let pending=Promise.resolve()
function queue<T>(work:()=>Promise<T>){
  const active=generation
  const current=()=>{
    if(active!==generation)throw new Error('ASSISTANT_DISABLED')
    return work()
  }
  const run=pending.then(current,current)
  pending=run.then(()=>{},()=>{})
  return run
}
export function saveSettings(s:Partial<Settings>&{key?:string;clearKey?:boolean}){
  return queue(async()=>{
    const previous=await getSettings()
    let settings:Settings
    try { settings=await invoke<Settings>('irAssistantSave',s) }
    catch(e){
      const current=await invoke<Settings>('irAssistantSettings').catch(()=>null)
      if(!current||current.baseUrl!==previous.baseUrl||current.model!==previous.model||
          current.allowChatTools!==previous.allowChatTools||current.scope!==previous.scope){
        stopChat()
        history=[]
        discardDrafts()
      }
      change({settings:current})
      throw e
    }
    if(settings.provider!==previous.provider||settings.baseUrl!==previous.baseUrl||settings.model!==previous.model||
       settings.allowChatTools!==previous.allowChatTools||settings.scope!==previous.scope||
       'key' in s||s.clearKey)clearChat()
    if(settings.scope!==previous.scope||settings.enabled!==previous.enabled||
       settings.allowDrafts!==previous.allowDrafts||settings.allowChatTools!==previous.allowChatTools||
       settings.baseUrl!==previous.baseUrl||settings.model!==previous.model)discardDrafts()
    change({settings,activity:settings.enabled?state.activity:undefined,error:settings.warning||''})
    return settings
  })
}
type AccountAction='locate'|'auto'|'reuse'|'login'|'cancel'|'switch'|'logout'|'usage'|'refresh'|'model'|'local'|'custom'|'gemini'|'install'
export async function account(action:AccountAction,id?:string,model?:string):Promise<Settings>{
  // Cancel must not wait behind the in-flight login.
  if(action==='cancel')return invoke<Settings>('irAssistantAccount',{action})
  if(state.busy||state.signingIn)throw Error(ui('请等待当前任务结束或先取消'))
  return queue(async()=>{
    const previous=await getSettings()
    if(state.busy||state.signingIn)throw Error(ui('请等待当前任务结束'))
    if(action==='login')change({signingIn:true,signingInId:id,error:''})
    const reconcile=(settings:Settings)=>{
      if(settings.provider!==previous.provider||settings.activeModel!==previous.activeModel||
        previous.allowChatTools!==settings.allowChatTools||(action==='login'||action==='reuse')&&settings.activeAccount===id||
        action==='logout'&&previous.activeAccount===id){
        clearChat();discardDrafts()
      }
      change({settings,error:''})
    }
    try{
      // File selection belongs to the Windows host. Never pass a path from the page.
      const args=action==='model'?{action,id,model}:id===undefined?{action}:{action,id}
      const settings=await invoke<Settings>('irAssistantAccount',args)
      reconcile(settings)
      return settings
    }catch(err){
      const current=await invoke<Settings>('irAssistantSettings').catch(()=>null)
      if(current)reconcile(current)
      else {history=[];discardDrafts();change({settings:null})}
      throw err
    }finally{if(action==='login')change({signingIn:false,signingInId:undefined})}
  })
}
export const testChat=async()=>{await invoke('irAssistantTest')}
export const copyConnection=async(kind:'token'|'config')=>{await invoke('irAssistantCopy',{kind})}
export const rotateToken=async()=>{change({settings:await invoke<Settings>('irAssistantRotate')});discardDrafts()}

let epoch=0
function discardDrafts(){
  epoch++
  window.dispatchEvent(new Event('ir-assistant-clear-drafts'))
  change({drafts:[]})
}
let generation=0
export function registerGallery(fn:Handler){
  handle=fn
  const web=window.chrome?.webview
  const active=++generation
  const receive=({data}:MessageEvent)=>{
      if(active!==generation||handle!==fn)return
      if(data?.event==='irAccountProgress'&&state.settings&&state.signingIn){
        change({settings:{...state.settings,accountNotice:String(data.text||'')}})
      }
      if(data?.event==='irAssistantDelta'&&data.requestId===turnId&&state.busy){
        const messages=state.messages.slice()
        messages[messages.length-1]={role:'assistant',content:(messages.at(-1)?.content??'')+data.text}
        change({messages})
      }
      if(data?.event==='irAssistantRequest'){
        const {requestId,name,args,scope,source}=data
        if(source==='mcp'&&(state.settings??state.localAccess)?.enabled){
          const labels:Record<string,string>={ir_status:'素材统计',ir_albums:'相册列表',ir_inspect:'素材详情',ir_search:'素材搜索',ir_preview:'授权预览',ir_organize:'整理草稿'}
          change({activity:'MCP · '+(ui(labels[name]||'图库请求'))+' · '+new Date().toLocaleTimeString()})
        }
        void dispatch(name,args,scope,source)
          .then(result=>({requestId,result}),e=>({requestId,error:reason(e)}))
          .then(reply=>active===generation?invoke('irAssistantResult',reply):undefined).catch(()=>{})
      }
  }
  web?.addEventListener('message',receive)
  const boot=web&&startupIdle.defer(()=>{
    if(state.settings||handle!==fn||active!==generation)return
    void invoke<Pick<Settings,'enabled'|'scope'>>('irAssistantBootstrap')
      .then(localAccess=>{if(active===generation)change({localAccess})})
      .catch(e=>{if(active===generation)change({error:reason(e)})})
  })
  return ()=>{
    boot?.cancel()
    web?.removeEventListener?.('message',receive)
    if(handle!==fn||active!==generation)return
    generation++
    epoch++
    turnId=''
    handle=undefined
    loaded=undefined
    history=[]
    state={signingIn:false,settings:null,drafts:[],busy:false,messages:[],error:'',canUndo:false}
    listeners.forEach(f=>f())
  }
}
async function dispatch(name:string,args:Record<string,unknown>,scope:Settings['scope'],source:Source){
  const access=state.settings??state.localAccess
  if(source!=='local'&&access&&scope!==access.scope)throw Error(ui('授权范围已更改'))
  if(!handle)throw Error(ui('请先打开 IR 图库'))
  if(source!=='local'&&!(source==='chat'&&name==='ir_image_check')&&!['ir_status','ir_search','ir_inspect','ir_albums','ir_preview','ir_organize'].includes(name))
    throw Error(ui('此操作仅允许在 IR 中确认'))
  const started=epoch
  const result=await handle(name,args,scope,source)
  if(started!==epoch&&source!=='local')throw Error(ui('权限已更新，旧任务已停止'))
  if(name==='ir_organize'&&result?.draftId){
    change({drafts:[{...result,source},...state.drafts.filter(d=>d.draftId!==result.draftId)].slice(0,10)})
  }
  if(name==='ir_apply'||name==='ir_dismiss')dropGalleryDraft(String(args.draftId))
  if(name==='ir_organize'&&source!=='local')return {...result,samples:result.samples.slice(0,5)}
  if(name==='ir_apply'||name==='ir_undo')change({canUndo:name==='ir_apply'})
  return result
}
export async function runTool(name:string,args:Record<string,unknown>={}){
  const settings=await getSettings()
  if((name==='ir_apply'||name==='ir_organize')&&!settings.allowDrafts)throw Error(ui('请先在 AI 与 MCP 设置中允许整理草稿'))
  return dispatch(name,args,settings.scope,'local')
}

const commandNames:Record<string,string>={统计:'stats',搜索:'search',无标签:'untagged',选中:'selected',相册:'albums',整理:'organize',标签:'tag',备注:'note',音乐:'music',歌手:'artist',专辑:'album'}
export function localCommandName(cmd:string) {
  return inEnglish() && Object.hasOwn(commandNames,cmd) ? commandNames[cmd] : cmd
}
async function localCommand(text:string){
  const [token,...rest]=text.split(/\s+/)
  const alias=Object.keys(commandNames).find(k=>'/'+commandNames[k]===token.toLowerCase())
  const cmd=alias?'/'+alias:token
  const value=rest.join(' ')
  if(cmd==='/统计'){
    const a=await runTool('ir_status')
    if(!a.total&&state.settings?.scope==='selection')return ui('还没有可用的选中项。请先在图库选择素材，或在设置中切换到「可见素材」。')
    return inEnglish()?'Total: '+a.total+' · Images: '+a.image+' · Videos: '+a.video+' · Audio: '+a.audio+' · Selected: '+a.selected:ui('当前范围共 {} 项，图片 {}、视频 {}、音频 {}。已选 {} 项。',a.total,a.image,a.video,a.audio,a.selected)
  }
  if(cmd==='/相册'){
    const r=await runTool('ir_albums')
    return r.items.map((a:{name:string;count:number})=>a.name+' · '+a.count).join('\n')||ui('当前范围没有相册。')
  }
  if(['/搜索','/选中','/无标签'].includes(cmd)){
    const r=await runTool('ir_search',{query:value,selected:cmd==='/选中',untagged:cmd==='/无标签',limit:20})
    return (r.warning?r.warning+'\n':'')+(inEnglish()?'Found '+r.total+' items'+(r.total>20?' (first 20 shown)':'')+'\n':(r.total>20?ui('找到 {} 项，显示前 20 项。',r.total):ui('找到 {} 项。',r.total))+'\n')+r.items.map((a:{name:string})=>'· '+a.name).join('\n')
  }
  const actions:Record<string,string>={'/整理':'album','/歌手':'artist','/专辑':'musicAlbum','/标签':'tag','/音乐':'music','/备注':'note'}
  if(!Object.hasOwn(actions,cmd))return inEnglish()?'Local commands: /stats, /search query, /untagged, /selected, /albums, /organize name, /tag text, /note text, /music, /artist, /album':ui('本地命令：/统计、/搜索 关键词、/无标签、/选中、/相册、/整理 相册名、/标签 词、/备注 内容、/音乐、/歌手、/专辑')
  if(['/整理','/标签','/备注'].includes(cmd)&&!value)throw Error(ui('请在命令后加空格和内容'))
  const r=await runTool('ir_search',{selected:true,limit:100})
  if(!r.total||r.total>100)throw Error(ui('请在图库选中 1–100 个可见素材'))
  const draft=await runTool('ir_organize',{ids:r.items.map((i:{id:number})=>i.id),action:actions[cmd],value})
  return draft.summary+(inEnglish()?'\nReview and confirm the draft.':ui('\n请在草稿卡片中核对并确认。'))
}
let turnId=''
let history:Message[]=[]
function remember(){
  if(!state.settings?.rememberHistory)return
  const messages=state.messages.slice(-80)
  while(messages.reduce((n,m)=>n+m.content.length,0)>180000)messages.shift()
  void invoke('irAssistantRecord',{messages}).catch(()=>change({error:ui('本地聊天记录未能保存')}))
}
export async function ask(text:string){
  text=text.trim()
  if(!text||state.busy||state.signingIn)return
  const requestId=crypto.randomUUID()
  turnId=requestId
  const user:Message={role:'user',content:text}
  const prefix=[...state.messages.slice(-78),user]
  const finish=(content:string)=>{if(turnId===requestId){change({busy:false,messages:[...prefix,{role:'assistant',content}]});remember()}}
  change({busy:true,error:'',messages:[...prefix,{role:'assistant',content:''}]})
  try{
    if(text.startsWith('/')){finish(await localCommand(text));return}
    const settings=await getSettings()
    if(settings.provider==='local')throw Error(ui('请先在「AI 与 MCP」中登录或选择本地指令。'))
    if(turnId!==requestId)return
    const messages=[...history.slice(-14),user]
    const reply=await invoke<string>('irAssistantAsk',{requestId,messages,provider:settings.provider,model:settings.activeModel})
    if(turnId!==requestId)return
    history=[...messages,{role:'assistant',content:reply}]
    finish(reply)
  }catch(e){
    if(turnId!==requestId)return
    change({error:reason(e),busy:false,messages:prefix})
  }
}
export function stopChat(){
  if(!state.busy)return
  const requestId=turnId
  turnId=''
  const messages=state.messages.slice()
  messages[messages.length-1]={role:'assistant',content:(messages.at(-1)?.content||'')+(inEnglish()?'\nStopped':ui('\n已停止'))}
  change({busy:false,messages})
  void invoke('irAssistantStop',{requestId}).catch(()=>{})
}
export function clearChat(){stopChat();history=[];change({messages:[],error:''});remember()}

