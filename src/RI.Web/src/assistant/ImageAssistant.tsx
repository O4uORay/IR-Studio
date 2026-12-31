import {useLayoutEffect, useRef, useState} from 'react'
import {
  ArrowUp, Check, ChevronDown, Copy, FileText, ImageUp, LoaderCircle, Palette,
  RotateCcw, ScanFace, ScanLine, Scissors, Sparkles, Square, Tags, Undo2, X
} from 'lucide-react'
import type {AssetDetail} from '../types'
import type {Attribution} from '../utils/imageCharacters'
import { tr as localLabel, useInterfaceLanguage} from '../utils/uiLanguage'
import {AssistantMarkdown} from './AssistantMarkdown'
import {providerName} from './AccountControls'
import {logos} from './AccountLogos'
import {useAssistant} from './gateway'
import {analyzeImage,localImageIntent} from './imageVision'
import type {ImageActions,ImageAnalysis,ImageMode} from './imageTypes'
import './imageAssistant.css'

type Props={
  detail:AssetDetail; actions:ImageActions;palette:string[];note:string;people?:Attribution[]
  onCopy:(text:string,label:string)=>void
}
const norm=(s:string)=>s.trim().normalize('NFKC').toLowerCase()
const errorText=(ex:unknown)=>ex instanceof Error?ex.message:String(ex)
const settingsPane=()=>window.dispatchEvent(new Event('ir-assistant-settings'))
type Job={mode:ImageMode;text:string}
type Role='answer'|'description'|'positive'|'negative'|'palette'

export function ImageAssistant({detail,actions,palette,note,people,onCopy}:Props){
  const en=useInterfaceLanguage()==='en'
  const t=(zh:string,english:string)=>en?english:localLabel(zh)
  const {settings,busy:chatting,signingIn}=useAssistant()
  const [input,type]=useState('')
  const [status,progress]=useState('')
  const [problem,fail]=useState('')
  const [retry,again]=useState<Job>()
  const [analysis,show]=useState<ImageAnalysis>()
  const [expanded,reveal]=useState<Role[]>([])
  const composer=useRef<HTMLTextAreaElement>(null)
  const report=useRef<HTMLDivElement>(null)
  const [chosenTags,tickTags]=useState<number[]>([])
  const [chosenPeople,tickPeople]=useState<number[]>([])
  const [withNote,tickNote]=useState(false)
  const [saving,save]=useState(false)
  const [notice,notify]=useState('')
  const [colors,expand]=useState(false)
  const current=useRef<AbortController|undefined>(undefined)
  const root=useRef<HTMLElement>(null)
  const latest=useRef(actions)
  const inactive=!settings||settings.provider==='local'
  const provider=providerName(settings,en)
  const logo=settings?.activeAccount&&Object.hasOwn(logos,settings.activeAccount)
    ?logos[settings.activeAccount as keyof typeof logos]:undefined
  const model=settings?.models.find(m=>m.slug===settings.activeModel)?.displayName||settings?.activeModel
  const visual=actions.allowed&&!inactive&&settings?.allowPreview&&settings.allowChatTools
  const working=!!status||saving
  const colorsShown=palette.slice(0,6).map(c=>c.toUpperCase())
  function availableTag(tag:string){return !detail.tags.some(v=>norm(v)===norm(tag))}
  function availablePerson(name:string){return !people?.some(v=>norm(v.name)===norm(name))}
  const alreadyNoted=(s:string)=>note.includes(s)
  const tags=(analysis?.tags??[]).filter((v,i)=>chosenTags.includes(i)&&availableTag(v))
  const characters=(analysis?.characters??[]).filter((v,i)=>chosenPeople.includes(i)&&availablePerson(v.name))
  const append=analysis?.description&&withNote&&!alreadyNoted(analysis.description)?analysis.description:''
  const count=tags.length+characters.length+Number(!!append)
  const hasFields=analysis&&(analysis.description||analysis.tags.length||analysis.characters.length)
  const settingsTip=inactive?t('登录账号','Sign in'):t('权限设置','Permissions')

  // The inspector keys this component to the exact asset revision. Aborting
  // also prevents a late response from opening the cutout dialog on a new image.
  useLayoutEffect(()=>{latest.current=actions})
  useLayoutEffect(()=>{
    const panel=root.current
    if(panel)panel.scrollIntoView({block:'nearest'})
    return ()=>{current.current?.abort();current.current=undefined}
  },[])
  useLayoutEffect(()=>{
    if(current.current){
      current.current.abort()
      current.current=undefined
      progress('');fail(t('模型或授权已变化，本次分析已停止。','Model or access changed. Analysis stopped.'))
    }
    show(undefined)
  },[actions.allowed,settings?.provider,settings?.activeModel,settings?.scope,settings?.allowPreview,settings?.allowChatTools])
  useLayoutEffect(()=>{
    // Keep the answer near its input. Do not pull the user back when they
    // have scrolled away to the file metadata while waiting for the model.
    const parent=root.current?.closest('.cs-inspector-scroll')
    const first=report.current?.querySelector('.iv-file')
    if(!analysis||!first||!parent||!composer.current)return
    const view=parent.getBoundingClientRect()
    const field=composer.current.getBoundingClientRect()
    const result=first.getBoundingClientRect()
    if(field.bottom>view.top&&field.top<view.bottom&&result.bottom>view.bottom-130)
      parent.scrollTop+=result.bottom-(view.bottom-Math.min(150,view.height*.46))
  },[analysis])
  function cancel(){
    current.current?.abort()
    current.current=undefined
    progress('');notify(t('已停止本次分析','Analysis stopped'))
  }
  function localCutout(){
    if(!latest.current.canCutout){fail(t('此图片暂不支持人物抠图。','Portrait cutout is unavailable for this image.'));return}
    try{latest.current.cutout()}catch(e){fail(errorText(e))}
  }
  async function request(mode:ImageMode,text=''){
    if(working||current.current)return
    notify('');fail('');again(undefined)
    const plan=mode==='ask'?localImageIntent(text):null
    if(plan?.unsupported){fail(plan.unsupported);return}
    if(plan?.palette)expand(true)
    if(plan&&!plan.vision){
      if(plan.cutout)localCutout()
      return
    }
    if(!visual||signingIn||chatting){
      const error=!actions.allowed?t('请单选一张非私密、可见的图库图片。','Select a single visible, non-private image.')
        :signingIn||chatting?t('请先完成登录或等待聊天结束。','Wait for sign-in or chat to finish.')
        :inactive?t('登录视觉模型，或在设置中连接自定义 API。','Sign in or configure a vision model.')
        :t('识别需要开启「模型调用图库工具」和「允许读取缩略图」。','Enable model access and thumbnail access first.')
      fail(error);again({mode,text})
      return
    }
    const task=new AbortController()
    current.current=task
    show(undefined);reveal([])
    progress(t('准备图片…','Preparing image…'))
    try{
      const output=await analyzeImage(detail,mode,text,task.signal,message=>{
        if(!task.signal.aborted)progress(message)
      })
      if(task.signal.aborted)return
      show(output)
      tickTags(output.tags.map((_,i)=>i))
      tickPeople([])
      tickNote(!!output.description)
      if(plan?.cutout)localCutout()
    }catch(e){
      if(!task.signal.aborted){fail(errorText(e));again({mode,text})}
    }finally{
      if(current.current===task){progress('');current.current=undefined}
    }
  }
  async function commit(undo:boolean){
    if(working)return
    fail('');again(undefined);notify('');save(true)
    try{
      if(undo)await actions.undo()
      else{
        if(!count||!settings?.allowDrafts||!actions.allowed)return
        await actions.apply({tags,note:append,characters})
        tickTags([]);tickPeople([]);tickNote(false)
      }
      notify(undo?t('已撤销上次应用','Changes undone'):t('已保存到当前图片','Saved to this image'))
    }catch(e){fail(errorText(e))}
    finally{save(false)}
  }

  function copy(kind:Role,value:string,name:string){
    const title=t('复制','Copy ')+name
    return <button type="button" className="iv-micro" title={title} aria-label={title}
      data-image-copy={kind} onClick={()=>onCopy(value,name)}><Copy size={12}/></button>
  }
  function output(kind:Exclude<Role,'palette'>,label:string){
    const text=analysis?.[kind]
    if(!text)return null
    const long=text.length>(kind==='positive'||kind==='negative'?240:350)||text.split('\n').length>10
    const opened=expanded.includes(kind)
    return <div className="iv-result-part" data-image-output={kind}>
      <div className="iv-row"><strong>{label}</strong>{copy(kind,text,label)}</div>
      <div className={long&&!opened?'iv-preview':'iv-full'}>
        {kind==='positive'||kind==='negative'?<div className="iv-prompt">{text}</div>:<AssistantMarkdown text={text}/>}
      </div>
      {long&&<button type="button" className="iv-show" aria-expanded={opened} data-image-expand={kind}
        onClick={()=>reveal(opened?expanded.filter(v=>v!==kind):[...expanded,kind])}>
        {opened?t('收起','Collapse'):t('展开全文','Read more')}<ChevronDown size={12}/>
      </button>}
    </div>
  }
  const quick=[
    ['analyze',ScanLine,t('识别图片','Analyze')],
    ['cutout',Scissors,t('人物抠图','Cutout')],
    ['tags',Tags,t('生成标签','Tags')],
    ['characters',ScanFace,t('识别角色','Characters')],
    ['describe',FileText,t('生成描述','Describe')],
    ['prompt',ImageUp,t('反推提示词','Prompts')],
  ] as const
  const check=(ids:number[],i:number)=>ids.includes(i)?ids.filter(v=>v!==i):[...ids,i]
  const placeholder=t('例如：抠出人物，背景透明','Ask about this image…')
  return <section className="ir-image-assistant" data-image-ai ref={root} aria-label={t('图片助手','Image assistant')}
    onKeyDown={e=>{
      e.stopPropagation()
      if(status&&e.key==='Escape'&&!e.nativeEvent.isComposing)cancel()
    }}>
    <header className="iv-row">
      <strong><Sparkles size={13}/>{t('图片助手','Image AI')}</strong>
      <button type="button" className="iv-provider" data-image-provider onClick={settingsPane}
        title={t('账号与权限','Account & permissions')+(model?' · '+model:'')} disabled={working}>
        {logo&&<img alt="" src={logo}/>}<span>{inactive?settingsTip:provider}</span><ChevronDown size={12}/>
      </button>
    </header>
    <div className="iv-actions">
      {quick.map(([mode,Icon,text])=><button type="button" key={mode} disabled={working}
        data-image-action={mode} onClick={()=>{if(mode==='cutout'){fail('');notify('');again(undefined);localCutout()}else void request(mode)}}
        title={mode==='cutout'?t('本地处理，不发送图片','Processed locally'):text}><Icon size={14}/>{text}</button>)}
    </div>
    <div className="iv-composer">
      <textarea ref={composer} rows={2} value={input} maxLength={1800} spellCheck={false} data-image-input
        placeholder={placeholder} aria-label={t('图片处理指令','Image instruction')} disabled={working}
        onChange={e=>type(e.target.value)} onKeyDown={e=>{
          if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){
            e.preventDefault()
            if(input.trim())void request('ask',input.trim())
          }
        }}/>
      <div className="iv-row">
        <button type="button" className="iv-color-action" aria-pressed={colors} data-image-action="palette" onClick={()=>expand(!colors)}>
          <Palette size={13}/>{t('色板','Palette')}
        </button>
        {status?<button type="button" className="iv-round" aria-label={t('停止分析','Cancel')} onClick={cancel} data-image-cancel><Square size={11} fill="currentColor"/></button>:
          <button type="button" data-image-send className="iv-round" aria-label={t('发送图片指令','Submit')}
            disabled={working||!input.trim()} onClick={()=>void request('ask',input.trim())}><ArrowUp size={15}/></button>}
      </div>
    </div>
    <small className="iv-hint">{visual?t('识别仅发送当前图预览 · 抠图在本机','Only this preview is shared · Local cutout'):t('抠图与色板可在本机使用','Cutout and palette work offline')}</small>
    {colors&&<div className="iv-palette" data-image-palette>
      <div className="iv-row"><strong>{t('本地主色','Local palette')}</strong>
        {!!colorsShown.length&&copy('palette',colorsShown.join(' '),t('色板','palette'))}
      </div>
      {colorsShown.length?<div>{colorsShown.map((c,i)=><button type="button" key={c+i} onClick={()=>onCopy(c,c)} title={t('复制 ','Copy ')+c}>
        <i style={{background:c}}/>{c}
      </button>)}</div>:<small>{t('暂无可提取的主色','No colors available')}</small>}
    </div>}
    {status&&<div className="iv-progress" role="status"><LoaderCircle size={14}/>{status}</div>}
    {problem&&<div className="iv-error" data-image-error role="alert">
      <span>{problem}</span>
      <div className="iv-row">
        <button type="button" data-image-permission onClick={settingsPane}>{t('账号与权限','Permissions')}</button>
        {retry&&<button type="button" data-image-retry onClick={()=>void request(retry.mode,retry.text)}><RotateCcw size={12}/>{t('重试','Retry')}</button>}
        <button type="button" aria-label={t('关闭提示','Dismiss')} onClick={()=>fail('')}><X size={13}/></button>
      </div>
    </div>}
    {analysis&&!status&&<div data-image-result className="iv-analysis" ref={report}>
      <div className="iv-file" title={detail.name}><Check size={12}/><span>{detail.name}</span></div>
      {analysis.answer!==analysis.description&&output('answer',t('分析','Analysis'))}
      {output('description',t('描述','Description'))}
      {analysis.description&&<label className="iv-select">
        <input type="checkbox" data-image-note disabled={saving||alreadyNoted(analysis.description)} checked={!!append} onChange={()=>tickNote(!withNote)}/>
        {alreadyNoted(analysis.description)?t('随记已有此描述','Already in memo'):t('追加到灵感随记','Append to memo')}
      </label>}
      {analysis.tags.length>0&&<div className="iv-result-part">
        <strong>{t('建议标签','Suggested tags')}</strong>
        <div className="iv-chips">{analysis.tags.map((tag,i)=>{
          const available=availableTag(tag)
          return <label key={i} title={available?tag:t('已有标签','Existing tag')}>
            <input data-image-tag type="checkbox" disabled={!available||saving} checked={available&&chosenTags.includes(i)} onChange={()=>tickTags(check(chosenTags,i))}/>
            <span>{tag}</span>
          </label>
        })}</div>
      </div>}
      {analysis.characters.length>0&&<div className="iv-result-part">
        <strong>{t('角色候选','Suggested characters')}</strong>
        {analysis.characters.map(({name,work},i)=>{
          const available=availablePerson(name)
          return <label className="iv-select" key={i}>
            <input data-image-character type="checkbox" disabled={!available||saving} checked={available&&chosenPeople.includes(i)} onChange={()=>tickPeople(check(chosenPeople,i))}/>
            <span>{name}{work&&' · '+work}{!available&&t('（已记录）',' (existing)')}</span>
          </label>
        })}
        <small>{t('识别可能有误，勾选后先加入待确认。','Selected names are added as candidates.')}</small>
      </div>}
      {output('positive',t('正向提示词','Positive prompt'))}
      {output('negative',t('负向提示词','Negative prompt'))}
      <button className="iv-return" type="button" data-image-return onClick={()=>{
        composer.current?.focus({preventScroll:true})
        composer.current?.select()
        composer.current?.scrollIntoView({block:'center'})
      }}><ArrowUp size={13}/>{t('返回输入','Back to input')}</button>
      {!!hasFields&&!settings?.allowDrafts&&<button type="button" className="iv-link" data-image-permission onClick={settingsPane}>
        {t('前往设置开启「整理草稿」','Enable drafts in preferences')}
      </button>}
    </div>}
    {(saving||notice)&&<div className="iv-status" role="status">{saving?t('正在保存…','Saving…'):notice}</div>}
    {(!!hasFields||actions.canUndo)&&!status&&<footer className="iv-row">
      {actions.canUndo&&<button type="button" data-image-undo disabled={working} onClick={()=>void commit(true)}><Undo2 size={12}/>{t('撤销','Undo')}</button>}
      {!!hasFields&&<button data-image-apply type="button" className="iv-apply" disabled={working||!actions.allowed||!settings?.allowDrafts||!count} onClick={()=>void commit(false)}>
        {t('应用所选','Apply')}{count?' · '+count:''}
      </button>}
    </footer>}
  </section>
}

