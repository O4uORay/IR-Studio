import {logos} from './AccountLogos'
import {useState} from 'react'
import {BadgeCheck, Check, ChevronDown, ExternalLink, FolderOpen, LoaderCircle, LogIn, LogOut, RefreshCw, Unplug, UserRound} from 'lucide-react'
import { tr as localLabel, useInterfaceLanguage} from '../utils/uiLanguage'
import {account, useAssistant, type Settings} from './gateway'

type Client = Settings['accounts'][number]['id']
const clients = [
  {id:'codex',name:'Codex',via:'ChatGPT',file:'codex.exe'},
  {id:'antigravity',name:'Antigravity',via:'Google',file:'agy.exe'},
  {id:'claude',name:'Claude Code',via:'Claude',file:'claude.exe'},
] as const

export function providerName(settings:Settings|undefined|null, en:boolean){
  if(!settings||settings.provider==='local')return en?'Local search':localLabel('本地查询')
  if(settings.provider==='custom')return settings.model||(en?'Custom API':localLabel('自定义 API'))
  return clients.find(c=>c.id===settings.provider)?.name??settings.provider
}

type Props={
  current:Settings
  dirty:boolean
  pending:boolean
  perform:(key:string,action:()=>Promise<unknown>,message:string)=>Promise<void>
}
export function AccountControls({current,dirty,pending,perform}:Props){
  const en=useInterfaceLanguage()==='en'
  const t=(cn:string,english:string)=>en?english:localLabel(cn)
  const {signingIn,signingInId}=useAssistant()
  const [leaving,select]=useState<Client>()
  const [cancelError,setCancelError]=useState('')
  const [cancelling,setCancelling]=useState(false)
  const waiting=pending||signingIn
  const blocked=waiting||dirty
  const provider=current.provider
  const selected=current.accounts.find(a=>a.id===provider&&a.connected)
  const run=(action:Parameters<typeof account>[0],id?:Client,model?:string)=>{
    select(undefined);setCancelError('')
    void perform(action,()=>account(action,id,model),'')
  }
  async function cancel(){
    setCancelling(true)
    try{await account('cancel')}
    catch(e){setCancelError(e instanceof Error?e.message:String(e))}
    finally{setCancelling(false)}
  }
  return <section className="ir-account" data-ai-accounts>
    <header>
      <h3><UserRound size={15}/>{t('订阅账号','Accounts')}</h3>
      <button data-ai-refresh onClick={()=>run('refresh')} disabled={waiting}><RefreshCw size={13}/>{t('刷新检测','Refresh')}</button>
    </header>
    <p>{t('IR 使用本机的官方命令行客户端。安装后刷新检测或指定路径，登录后按账号套餐使用。','IR uses official command-line clients on this PC. After installation, refresh or locate the program. Your plan limits apply.')}</p>
    <div className="ir-account-list">
      {clients.map(({id,name,via,file})=>{
        const entry=current.accounts.find(a=>a.id===id)
        const available=entry?.available,connected=entry?.connected
        const active=provider===id&&connected
        const authorizing=signingIn&&signingInId===id
        const title=name
        const manual=entry?.manual
        const status=available
          ?manual?t('已手动指定','Selected manually'):t('已检测到客户端','Client detected')
          :entry?.availabilityState==='desktop'?t('已安装桌面版，未找到 '+file,'Desktop app detected. Missing '+file)
          :entry?.availabilityState==='invalid'?t('程序未通过验证','Client verification failed')
          :entry?.availabilityState==='lost'||manual?t('指定的程序不可用','Selected program unavailable')
          :t('未检测到可用客户端','No compatible client found')
        const detail=authorizing?t('请在浏览器完成授权，然后返回 IR','Finish authorization in your browser and return to IR')
          :connected&&entry?.linked?t('沿用已有登录','Existing session')
          :connected&&entry?.detail?entry.detail:available?status+' · '+via:status
        const pick=t('选择 '+name+' 的官方命令行程序（'+file+'）','Locate the official '+name+' CLI ('+file+')')
        return <div key={id} data-ai-client={id} className={'ir-account-item'+(active?' current':'')}>
          <div className="ir-account-identity">
            <div className="ir-account-icon"><img src={logos[id]} alt="" data-client-logo={id} draggable={false}/></div>
            <div>
              <div className="ir-account-name"><strong>{title}</strong>
                {connected&&<span><BadgeCheck size={12}/>{active?t('使用中','Active'):t('已登录','Signed in')}</span>}</div>
              <p data-ai-detected={id} data-available={!!available}
                title={en?status+' · '+file:entry?.availabilityHint||status}>{detail}</p>
            </div>
          </div>
          <div className="ir-account-actions">
            {!connected&&!authorizing&&<>
              {manual&&<button type="button" data-ai-auto={id} disabled={blocked} onClick={()=>run('auto',id)}
                aria-label={t('恢复自动检测 ','Restore auto-detection for ')+name}>{t('恢复自动','Use auto')}</button>}
              <button type="button" data-ai-locate={id} disabled={blocked} onClick={()=>run('locate',id)}
                title={pick} aria-label={pick}><FolderOpen size={13}/>{t('指定路径','Locate')}</button>
            </>}
            {authorizing?<LoaderCircle className="ir-ai-pulse" size={15} aria-hidden/>:
             !available?<button data-ai-install={id} disabled={waiting} onClick={()=>run('install',id)}>{t('前往官网','Official site')}<ExternalLink size={12}/></button>:
             connected?<>{!active&&<button data-ai-switch={id} disabled={blocked} onClick={()=>run('switch',id)}>{t('使用','Use')}</button>}
              <button data-ai-logout={id} disabled={blocked} aria-expanded={leaving===id} aria-label={t('退出 ','Sign out of ')+title}
                title={t('退出登录','Sign out')} onClick={()=>select(leaving===id?undefined:id)}><LogOut size={14}/></button>
             </>:<>
             {current.canReuse&&<button type="button" data-ai-reuse={id} disabled={blocked}
               title={t('使用官方客户端已有的登录状态，不复制密钥。','Use the existing client profile without copying credentials.')}
               onClick={()=>run('reuse',id)}>{t('沿用已有登录','Use existing login')}</button>}
             <button className="ir-account-login"  data-ai-login={id} disabled={blocked} onClick={()=>run('login',id)}>
              <LogIn size={13}/>{t('登录','Sign in')}</button></>}
          </div>
          {leaving===id&&connected&&<div className="ir-account-confirm">
            <p>{t('确认退出 IR 中的 '+name+' 连接？退出后可更换程序路径。','Disconnect '+name+' from IR? You can change its location after signing out.')}</p>
            <button disabled={waiting} onClick={()=>select(undefined)}>{t('取消','Cancel')}</button>
            <button disabled={blocked} data-ai-logout-confirm={id} onClick={()=>run('logout',id)}>{t('确认退出','Sign out')}</button>
          </div>}
        </div>
      })}
    </div>
    {signingIn&&<div className="ir-account-wait" role="status">
      <LoaderCircle className="ir-ai-pulse" size={14}/><span>{current.accountNotice||t('正在等待授权…','Waiting for sign-in…')}</span>
      <button disabled={cancelling} data-ai-cancel-login onClick={()=>void cancel()}>{t('取消登录','Cancel sign-in')}</button>
    </div>}
    {cancelError&&<p role="alert">{cancelError}</p>}
    {!signingIn&&current.accountNotice&&<p className="ir-account-status" role="status">{current.accountNotice}</p>}
    {selected&&<div className="ir-account-model">
      <label htmlFor="ir-account-model">{t('当前模型','Model')}</label>
      <div>
        <select id="ir-account-model" data-ai-account-model disabled={blocked||!current.models.length}
          value={current.activeModel} onChange={e=>run('model',selected.id,e.target.value)}>
          {!current.models.some(m=>m.slug===current.activeModel)&&<option value={current.activeModel}>{current.activeModel||t('自动选择','Automatic')}</option>}
          {current.models.map(m=><option key={m.slug} value={m.slug}>{m.displayName||m.slug}</option>)}
        </select>
        <ChevronDown size={14}/>
      </div>
    </div>}
    <div className="ir-account-local">
      <span><Unplug size={13}/>{t('仅使用本地指令','Local actions only')}</span>
      {provider==='local'?<span><Check size={13}/>{t('使用中','Active')}</span>:
        <button data-ai-provider="local" disabled={blocked} onClick={()=>run('local')}>{t('切换到本地','Switch to local')}</button>}
    </div>
    {current.accounts.some(a=>a.connected)&&<p>{t('更换客户端路径前，请先退出对应账号。','Sign out of the account before changing its client location.')}</p>}
    <p>{dirty?t('请先保存或还原下方的 API 配置。','Save or discard the API changes below first.'):
      t('切换账号或模型会清空当前对话，请重新检查图库授权。','Switching account or model clears the chat. Review gallery access afterwards.')}</p>
  </section>
}
