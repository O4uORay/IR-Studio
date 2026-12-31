import {useEffect, useState} from 'react'
import {Check, Copy, KeyRound, LoaderCircle, MessageCircle, MousePointer2, RotateCcw, ShieldCheck, Unplug, X} from 'lucide-react'
import { tr as localLabel, useInterfaceLanguage} from '../utils/uiLanguage'
import {AccountControls,providerName} from './AccountControls'
import {account,copyConnection, getSettings, rotateToken, saveSettings, testChat, useAssistant, type Settings} from './gateway'

type Feature='rememberHistory'|'allowPreview'|'allowDrafts'|'allowChatTools'|'enabled'
type Patch=Parameters<typeof saveSettings>[0]

export function AssistantSettings({onOpen}:{onOpen:()=>void}){
  const en=useInterfaceLanguage()==='en'
  const tr=(zh:string,english:string)=>en?english:localLabel(zh)
  const {settings,busy,signingIn}=useAssistant()
  const [job,setJob]=useState('')
  const [status,setStatus]=useState(''),[error,fail]=useState('')
  const [edit,setEdit]=useState<Partial<Pick<Settings,'baseUrl'|'model'>>>({})
  const [key,setKey]=useState(''),[erase,forget]=useState(false)
  const [confirm,renew]=useState(false)
  const [port,setPort]=useState<string>()
  const pending=!!job||busy||signingIn
  const base=edit.baseUrl??settings?.baseUrl??''
  const model=edit.model??settings?.model??''
  const changed=base.trim()!==(settings?.baseUrl||'')
  const needsKey=changed&&settings?.hasKey&&!key.trim()&&!erase
  const dirty=changed||model.trim()!==(settings?.model||'')||!!key.trim()||erase
  const message=tr('已保存','Saved')
  const usingAccount=settings&&settings.provider!=='custom'&&settings.provider!=='local'
  const activeModel=usingAccount?(settings.models.find(m=>m.slug===settings.activeModel)?.displayName||settings.activeModel||tr('自动选择','Automatic')):''
  async function perform(name:string,action:()=>Promise<unknown>,success:string){
    if(job)return
    setStatus('');fail('');setJob(name)
    try{await action();setStatus(success)}
    catch(e){fail(e instanceof Error?e.message:String(e))}
    finally{setJob('')}
  }
  function load(){void perform('load',getSettings,'')}
  useEffect(()=>{load()},[])
  useEffect(()=>{
    if(!status)return
    const id=window.setTimeout(()=>setStatus(''),3500)
    return()=>window.clearTimeout(id)
  },[status])
  async function saveModel(){
    const patch:Patch={baseUrl:base.trim(),model:model.trim()}
    if(key.trim())patch.key=key.trim()
    else if(erase)patch.clearKey=true
    await saveSettings(patch)
    setKey('');forget(false);setEdit({})
  }
  const update=(patch:Patch,name:string)=>void perform(name,()=>saveSettings(patch),message)
  const toggle=(field:Feature,text:string,help:string)=>{
    const on=!!settings?.[field]
    return <div className="ir-ai-option"><div><strong>{text}</strong><p>{help}</p></div>
      <button type="button" className="ir-ai-switch" role="switch" aria-checked={on} aria-label={text}
        data-ai-history={field==='rememberHistory'?true:undefined}
        data-ai-enabled={field==='enabled'?true:undefined}
        data-ai-tools={field==='allowChatTools'?true:undefined}
        data-ai-preview={field==='allowPreview'?true:undefined}
        data-ai-drafts={field==='allowDrafts'?true:undefined}
        disabled={pending||(field==="enabled"&&port!==undefined&&Number(port)!==settings?.port)} onClick={()=>update({[field]:!on},field)}>
        <span/>
      </button>
    </div>
  }
  const copy=(kind:'config'|'token',title:string)=><button data-ai-copy={kind} disabled={pending}
    onClick={()=>void perform(kind,()=>copyConnection(kind),tr('已复制到剪贴板，请仅粘贴到可信客户端。','Copied. Paste only in a trusted client.'))}>
    <Copy size={13}/>{title}
  </button>
  return <div className="ir-ai-settings" data-ai-settings>
    <header><div><h2>{tr('AI 助手','AI assistant')}</h2>
      <p>{tr('当前使用','Using')+' · '+providerName(settings,en)}{activeModel?' · '+activeModel:''}</p></div>
      <button className="ir-ai-primary" data-ai-open onClick={onOpen} disabled={dirty||!!job||signingIn} title={dirty?tr('保存或还原编辑中的配置后打开','Save model changes before opening chat'):undefined}><MessageCircle size={14}/>{tr('打开聊天','Open chat')}</button>
    </header>
    {(status||error||(job&&job!=='login'))&&<div className="ir-ai-notice" role={error?'alert':'status'}>
      {job?<LoaderCircle className="ir-ai-pulse" size={14}/>:!error&&<Check size={14}/>}
      <span>{error||status||(job==='test'?tr('正在测试模型…','Testing model…'):tr('处理中…','Working…'))}</span>
      {!job&&<button aria-label={tr('关闭提示','Dismiss')} onClick={()=>{fail('');setStatus('')}}><X size={13}/></button>}
    </div>}
    {!settings?!job&&<button onClick={load}>{tr('重新加载','Retry')}</button>:<>
      <AccountControls current={settings} pending={pending} dirty={dirty} perform={perform}/>
      <section className="ir-custom-api">
        <details open={settings.provider==='custom'||dirty||undefined}>
          <summary data-ai-custom-toggle>
            <KeyRound size={15}/>{tr('自定义 API','Custom API')}
            <small>{settings.provider==='custom'?tr('使用中','Active'):tr('可选','Optional')}</small>
          </summary>
        {settings.baseUrl&&settings.model&&settings.provider!=='custom'&&<footer>
          <button data-ai-provider="custom" disabled={pending||dirty} onClick={()=>void perform('custom',()=>account('custom'),message)}>
            {tr('使用已保存的模型','Use saved model')}
          </button>
        </footer>}
        <form autoComplete="off" onSubmit={e=>{e.preventDefault();if(!pending&&dirty&&!needsKey)void perform('save',saveModel,message)}}>
          <label>{tr('接口地址','Base URL')}
            <input data-ai-base type="url" disabled={pending} value={base} placeholder="https://api.openai.com/v1"
              autoCapitalize="none" spellCheck={false} onChange={e=>setEdit({...edit,baseUrl:e.target.value})}/>
          </label>
          <label>{tr('模型名称','Model ID')}
            <input data-ai-model disabled={pending} value={model} placeholder={tr('使用服务商提供的模型 ID','Enter the provider’s model ID')}
              spellCheck={false} onChange={e=>setEdit({...edit,model:e.target.value})}/>
          </label>
          <label>API Key
            <input data-ai-key disabled={pending||erase} value={key} type="password" autoComplete="new-password" maxLength={4096}
              placeholder={erase?tr('保存后清除密钥','Will remove on save'):settings.hasKey?tr('已保存 · 留空保留现有密钥','Saved · Leave blank to keep'):tr('仅在服务要求时填写','Only if required')}
              onChange={e=>setKey(e.target.value)}/>
          </label>
          {settings.hasKey&&<label className="ir-ai-erase">
            <input type="checkbox" disabled={pending} checked={erase} onChange={e=>{forget(e.target.checked);setKey('')}}/>
            {tr('保存时清除现有密钥','Remove saved key on save')}
          </label>}
          {needsKey&&<p role="alert">{tr('服务地址已变化，请重新输入密钥或勾选清除旧密钥。','The address changed. Provide a new key or remove the old one.')}</p>}
          <p>{tr('支持 /v1 或完整聊天端点。测试会发送简短请求，可能消耗额度。保存模型将重新请求图库授权。切换服务、模型或访问范围将清空对话。','Use /v1 or a full chat endpoint. Testing may use credits. Saving resets model access. Changing provider, model or scope clears this chat.')}</p>
          <footer>
            <button type="button" data-ai-test disabled={pending||dirty||!base.trim()||!model.trim()} onClick={()=>void perform('test',testChat,tr('连接成功，模型已响应。','Connected. The model responded.'))}>{tr('测试连接','Test connection')}</button>
            <button className="ir-ai-primary" data-ai-save type="submit" disabled={pending||!dirty||!!needsKey}>{tr('保存并使用','Save and use')}</button>
          </footer>
        </form>
        </details>
      </section>
      <section>
        {toggle('rememberHistory',tr('本机保留对话','Save this conversation'),tr('仅管理 IR 加密存档，最多 80 条，重启后只供查看。关闭会清除此存档。各官方客户端另有会话和隐私设置。','Store up to 80 encrypted messages for viewing after restart. Turning off clears the archive.'))}
      </section>
      <section>
        <h3><ShieldCheck size={16}/>{tr('图库权限','Library permissions')}</h3>
        <p>{tr('权限变更立即生效。仅限当前图库页面，始终排除私密、隐藏与 Phone 内容。','Permissions apply immediately. Hidden and private content always stays excluded.')}</p>
        <div className="ir-ai-segment" role="group" aria-label={tr('授权范围','Scope')}>
          <button data-ai-scope="selection" aria-pressed={settings.scope==='selection'} disabled={pending} onClick={()=>update({scope:'selection'},'scope')}><MousePointer2 size={13}/>{tr('仅当前选择','Selection only')}</button>
          <button data-ai-scope="visible" aria-pressed={settings.scope==='visible'} disabled={pending} onClick={()=>update({scope:'visible'},'scope')}>{tr('可见素材','Visible media')}</button>
        </div>
        {toggle('allowChatTools',tr('模型调用图库工具','Model access'),tr('允许向当前模型提供授权范围内的素材信息。','Share scoped asset information with your model.'))}
        {toggle('allowPreview',tr('允许读取缩略图','Allow thumbnail access'),tr('客户端可能将预览图发送到云端模型。','A client may transmit thumbnails to a cloud model.'))}
        {toggle('allowDrafts',tr('整理草稿','Organization drafts'),tr('只生成待确认的整理方案。在 IR 中确认后才会应用。','Drafts require your confirmation in IR before changes are applied.'))}
      </section>
      <section>
        {settings.warning&&<p role="alert">{settings.warning}</p>}
        <h3><Unplug size={15}/>{tr('外部连接','External access')}</h3>
        {toggle('enabled',tr('启用 MCP 服务','Enable MCP server'),tr('仅监听本机地址。内置聊天无需开启此项。','Listens on this computer only. Built-in chat works independently.'))}
        {!settings.enabled&&<div className="ir-ai-port">
          <label htmlFor="ir-ai-port">{tr('本机端口','Port')}</label>
          <input data-ai-port id="ir-ai-port" type="number" min={1024} max={65535} disabled={pending}
            value={port??settings.port} onChange={e=>setPort(e.target.value)}/>
          <button data-ai-save-port disabled={pending||port===undefined||!Number.isInteger(Number(port))||Number(port)<1024||Number(port)>65535}
            onClick={()=>void perform('port',async()=>{await saveSettings({port:Number(port)});setPort(undefined)},message)}>
            {tr('保存端口','Save port')}
          </button>
        </div>}
        {settings.enabled&&<>
          <code data-ai-url>{settings.url}</code>
          <p>{tr('配置含密钥，仅粘贴到可信客户端。','Keep these credentials private. Paste them only into trusted local clients.')}</p>
          <footer>
            {copy('config',tr('复制 Codex 配置','Copy config'))}
            {copy('token',tr('复制令牌','Copy token'))}
            <button data-ai-rotate disabled={pending} onClick={()=>renew(!confirm)}><RotateCcw size={13}/>{tr('重置令牌','Rotate token')}</button>
          </footer>
          {confirm&&<div className="ir-ai-rotate">
            <p>{tr('旧令牌将立即失效，已连接的客户端需要重新配置。','The current token will expire and clients must reconnect.')}</p>
            <footer>
              <button disabled={pending} onClick={()=>renew(false)}>{tr('取消','Cancel')}</button>
              <button data-ai-confirm-rotate disabled={pending} onClick={()=>void perform('rotate',async()=>{await rotateToken();renew(false)},tr('令牌已更新。','Token rotated.'))}>{tr('确认重置','Rotate now')}</button>
            </footer>
          </div>}
        </>}
      </section>
    </>}
  </div>
}

