import {useEffect,useRef,useState} from 'react'
import {createPortal} from 'react-dom'
import {ArrowUpRight, Mic, Square, Undo2, WandSparkles, X} from 'lucide-react'
import {invoke} from '../bridge'
import {tr as ui,useInterfaceLanguage} from '../utils/uiLanguage'
import type {Entry} from './calendar'
import {TimePreview} from './TimePreview'
import {ProposalRow} from './ProposalRow'
import {hasQuickText} from './draftChanges'
import {parsePlan,type Proposal} from './quickPlan'
import {asEntry,savePlan,undoPlan,type Receipt} from './savePlan'
import './quickAdd.css'

type Props={desktop?:{tabs?:React.ReactNode;active:boolean;day?:string;close:()=>void;save:typeof savePlan};capture?:number;entries:Entry[];go:(day:string)=>void;toast:(msg:string)=>void}
let consumedCapture:number|undefined
export function QuickAdd({capture,entries,go,toast,desktop}:Props){
  const lang=useInterfaceLanguage()
  const [open,expand]=useState(!!desktop),[busy,setBusy]=useState(false)
  const [text,input]=useState(''),[rows,setRows]=useState<Proposal[]>([])
  const [error,warn]=useState(''),[receipt,remember]=useState<Receipt>()
  const [listening,listen]=useState(false),[discard,ask]=useState(false)
  const [language,choose]=useState(lang)
  const pending=useRef(false)
  useEffect(()=>{if(capture&&capture!==consumedCapture){consumedCapture=capture;expand(true);choose(lang)}},[capture])
  const dirty=hasQuickText(text)
  const parse=(text:string)=>parsePlan(text,new Date(),desktop?.day)
  const selected=rows.filter(r=>r.include)
  const all=selected.length===rows.length
  const mixed=selected.length>0&&!all
  const events=rows.length?[...entries,...selected.filter(p=>p.type==='event').map(p=>asEntry(p))]:[]
  function reset(){if(desktop){desktop.close();return}expand(false);ask(false);input('');setRows([]);warn('')}
  function stop(){if(pending.current)void invoke('journalVoiceStop').catch(()=>{})}
  function leave(){
    if(busy)return
    if(listening){stop();return}
    if(dirty)ask(true)
    else reset()
  }
  useEffect(()=>()=>{
    if(pending.current){pending.current=false;void invoke('journalVoiceStop').catch(()=>{})}
  },[])
  useEffect(()=>{
    if(!open||desktop?.active===false)return
    const escape=(e:KeyboardEvent)=>{
      if(e.key==='Escape'&&!e.isComposing){e.preventDefault();e.stopImmediatePropagation();if(discard)ask(false);else leave()}
    }
    window.addEventListener('keydown',escape,true)
    window.addEventListener('blur',stop)
    return ()=>{window.removeEventListener('keydown',escape,true);window.removeEventListener('blur',stop)}
  })
  async function voice(){
    if(pending.current){stop();return}
    warn('');listen(true);pending.current=true
    try{
      const reply=await invoke<{available:boolean;text?:string}>('journalVoice',{language,probe:false})
      if(!pending.current)return
      if(reply.text){
        const spoken=[text,reply.text].filter(Boolean).join('\n')
        input(spoken)
        const proposals=parse(spoken)
        setRows(proposals.length<=32?proposals:[])
        if(proposals.length>32)warn(ui('一次最多整理 32 项，请分段输入'))
      }else warn(reply.available?ui('没有听清，请再试一次或输入文字'):ui('听写暂不可用，请检查语音语言和麦克风权限，或使用键盘输入'))
    }catch{warn(ui('听写暂不可用，请检查语音语言和麦克风权限，或使用键盘输入'))}
    finally{pending.current=false;listen(false)}
  }
  function preview(){
    if(!text.trim()||busy||listening)return
    const drafts=parse(text)
    warn(drafts.length>32?ui('一次最多整理 32 项，请分段输入'):'')
    setRows(drafts.length>32?[]:drafts)
  }
  function update(id:string,values:Partial<Proposal>){
    warn('')
    setRows(old=>old.map(r=>r.id===id?{...r,...values}:r.parent===id&&(values.repeat&&values.repeat!=='once'||values.type&&values.type!=='event')?{...r,parent:undefined}:r))
  }
  async function save(){
    if(busy)return
    setBusy(true)
    try{
      const result=await (desktop?.save??savePlan)(rows)
      remember(result)
      go(result.items[0].day)
      if(desktop)return
      reset()
      toast(ui('已添加 {} 项',selected.length))
    }catch(e){warn(e instanceof Error&&/[\u4e00-\u9fff]|Please|Check|Select/.test(e.message)?e.message:ui('未保存，请检查日期、提醒与磁盘空间'))}
    finally{setBusy(false)}
  }
  async function undo(){
    if(busy||!receipt)return
    setBusy(true)
    try{await undoPlan(receipt);remember(undefined);toast(ui('已撤销本次添加'))}
    catch{toast(ui('记录已更改，无法整批撤销'))}
    finally{setBusy(false)}
  }
  const editor=<textarea autoFocus rows={2} value={text} maxLength={4000} disabled={listening} aria-label={ui('说说你的安排')}
            placeholder={ui('明早 9 点到 11 点整理照片，下午 2 点到 5 点剪辑视频。')}
            onChange={e=>{input(e.target.value);setRows([]);warn('')}}
            onKeyDown={e=>{if(e.ctrlKey&&e.key==='Enter'&&!e.nativeEvent.isComposing)preview()}}/>
  return <div className="qp-launch">
    <button onClick={()=>{expand(true);choose(lang)}}><WandSparkles size={16}/>{ui('说说你的安排…')}<ArrowUpRight size={15}/></button>
    {receipt&&<button disabled={busy} onClick={undo}><Undo2 size={14}/>{ui('撤销添加')}</button>}
    {open&&desktop?.active!==false&&createPortal(<div className="jr-backdrop cs-nb-workspace">
      <section className="jr-editor qp" role="dialog" aria-modal="true" aria-label={ui('快速记录')} data-journal-dirty={dirty||busy||listening}>
        <header>{desktop?.tabs||<><WandSparkles size={17}/><strong>{ui('快速记录')}</strong><small>{ui('本机整理')}</small></>}<button aria-label={ui('关闭')} onClick={leave}><X size={16}/></button></header>
        <fieldset disabled={busy||discard}>
          {desktop?<TimePreview text={text} day={desktop.day} active={!rows.length&&!listening}>{editor}</TimePreview>:editor}
          <div className="qp-controls">
            <button className={listening?'qp-recording':''} onClick={voice}>
              {listening?<Square size={14}/>:<Mic size={15}/>}{listening?ui('停止听写'):ui('语音输入')}</button>
            <select disabled={listening} aria-label={ui('听写语言')} value={language} onChange={e=>choose(e.target.value as 'zh'|'en')}>
              <option value="zh">{ui('中文')}</option><option value="en">English</option></select>
            {desktop&&!rows.length&&<small className="qp-local">{ui('本机整理')}</small>}
            {rows.length>0&&<button className="qp-refresh" disabled={!dirty||listening} onClick={preview}>{ui('重新整理')}</button>}
          </div>
          {listening?<small>{ui('正在使用 Windows 本机听写，最长 45 秒。停止后显示文字。')}</small>:!desktop&&!rows.length&&<small>{ui('可说多件事，换行或用逗号分开。只在确认后保存。')}</small>}
          {rows.length>0&&<div className="qp-summary">
            <label><input type="checkbox" checked={all} ref={el=>{if(el)el.indeterminate=mixed}}
              onChange={()=>{warn('');setRows(prev=>prev.map(r=>({...r,include:!all})))}}/>{ui('全选')}</label>
            <strong>{ui('识别到 {} 项',rows.length)}</strong>
            {selected.some(p=>p.confirm)&&<span>{ui('请先核对标记的日期或内容')}</span>}
          </div>}
          {rows.map(row=><ProposalRow key={row.id} row={row} rows={rows} events={events} change={v=>update(row.id,v)}/>)}
        </fieldset>
        {error&&<div role="alert">{error}</div>}
        {discard?<footer><span>{ui('放弃未保存的修改？')}</span><button onClick={()=>ask(false)}>{ui('返回')}</button><button className="jr-danger" onClick={reset}>{ui('放弃修改')}</button></footer>
          :<footer>{rows.length>0?<small>{ui('选中 {} 项',selected.length)}</small>:<small>Ctrl + Enter</small>}<button disabled={busy} onClick={leave}>{ui('取消')}</button>
            {rows.length?<button className="jr-primary" disabled={busy||listening||!selected.length||selected.some(p=>p.confirm)} onClick={save}>{ui('确认添加')}</button>
              :<button className="jr-primary" disabled={!dirty||listening||busy} onClick={preview}>{ui('整理成清单')}</button>}</footer>}
      </section>
    </div>,document.body)}
  </div>
}
