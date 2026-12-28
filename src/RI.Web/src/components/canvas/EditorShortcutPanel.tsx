import { tr as ui, useInterfaceLanguage } from '../../utils/uiLanguage.ts'
import {useEffect,useState} from 'react'
import {Check,Download,RotateCcw,Search,Upload,X} from 'lucide-react'
import {
  artInkKeys,assignEditorKey,displayEditorKey,doubleHint,editorActions,effective,eventStroke,
  type EditorAction,type EditorBindings,type EditorScope
} from '../../utils/editorBindings'
import {exportEditorShortcuts,importEditorShortcuts,saveEditorShortcuts,useEditorShortcuts} from '../../utils/editorShortcuts'
import '../../styles/editor-shortcuts.css'

type RecordSlot={action:EditorAction;slot:0|1}
const scopes=[['cut','IR Cut'],['prism','IR Prism'],['art','画册']] as const
export default function EditorShortcutPanel(){
  useInterfaceLanguage()
  const settings=useEditorShortcuts()
  const [scope,choose]=useState<EditorScope>('cut'),[query,search]=useState('')
  const [record,setRecord]=useState<RecordSlot>()
  const [feedback,setFeedback]=useState(''),[busy,setBusy]=useState(false),[confirm,setConfirm]=useState<'reset'|'import'>()
  const ink=artInkKeys()
  async function task(fn:()=>Promise<string>){
    setConfirm(undefined);setRecord(undefined);setBusy(true)
    try{setFeedback(await fn())}
    catch(err){setFeedback(err instanceof Error?err.message:String(err))}
    finally{setBusy(false)}
  }
  function save(next:EditorBindings,label:string){
    return task(async()=>{await saveEditorShortcuts(next);return label})
  }
  function assign({action,slot}:RecordSlot,key:string|null){
    try{
      const next=assignEditorKey(settings,action.id,slot,key,ink)
      void save(next,(key?ui("已设置"):ui("已清除"))+' · '+ui(action.title))
    }catch(e){
      setFeedback(e instanceof Error?e.message:String(e))
    }
  }
  function reset(action?:EditorAction){
    const next={...settings,bindings:{...settings.bindings}}
    for(const a of editorActions)if(action?a.id===action.id:a.scope===scope)delete next.bindings[a.id]
    return save(next,ui("已恢复默认快捷键"))
  }
  useEffect(()=>{
    if(!record)return
    const capture=(event:KeyboardEvent)=>{
      event.preventDefault();event.stopImmediatePropagation()
      if(event.repeat||event.isComposing||event.key==='Process')return
      if(event.key==='Escape'){setRecord(undefined);setFeedback(ui("已取消录制"));return}
      const input=eventStroke(event)
      if(input)assign(record,input)
      else if(!['Alt','Control','Shift','Meta'].includes(event.key))setFeedback(ui("不支持该键，请换一个组合"))
    }
    const exit=()=>{setRecord(undefined);setFeedback(ui("已取消录制"))}
    const outside=(e:PointerEvent)=>{if(!(e.target as Element)?.closest?.('[data-shortcut-recorder]'))exit()}
    window.addEventListener('pointerdown',outside,true)
    window.addEventListener('keydown',capture,true)
    window.addEventListener('blur',exit)
    return ()=>{window.removeEventListener('keydown',capture,true);window.removeEventListener('pointerdown',outside,true);window.removeEventListener('blur',exit)}
  },[record,settings])
  const term=query.trim().replace(/\s+/g,'').toLowerCase()
  const actions=editorActions.filter(a=>a.scope===scope&&(!term||
    [ui(a.title),ui(a.group),a.title,a.group,a.id,doubleHint(settings,a,ink),...effective(settings,a,ink).map(displayEditorKey)]
      .join(' ').toLowerCase().replace(/\s+/g,'').includes(term)))
  const label=ui(scopes.find(([id])=>id===scope)![1])
  return <section className="es-panel" data-editor-shortcuts aria-label={ui("编辑器快捷键")}>
    <div className="es-heading"><strong>{ui("编辑器快捷键")}</strong>
      <button type="button" title={ui("导入全部编辑器快捷键")} disabled={busy} onClick={()=>setConfirm('import')}><Upload size={13}/> {ui("导入")}</button>
      <button type="button" title={ui("导出全部编辑器快捷键")} disabled={busy} onClick={()=>task(async()=>await exportEditorShortcuts()?ui("已导出快捷键配置"):ui("已取消导出"))}><Download size={13}/> {ui("导出")}</button>
      <button type="button" title={ui("重置当前编辑器")} disabled={busy} onClick={()=>setConfirm('reset')}><RotateCcw size={13}/> {ui("重置")}</button>
    </div>
    <div className="es-switch">
      {scopes.map(([id,name])=><button key={id} aria-pressed={scope===id} type="button" onClick={()=>{choose(id);setFeedback('');setRecord(undefined);setConfirm(undefined)}}>{ui(name)}</button>)}
      <label><Search size={14}/><input type="search" aria-label={ui("搜索编辑器快捷键")} value={query} placeholder={ui("搜索操作或按键")} onChange={e=>search(e.target.value)}/></label>
    </div>
    {confirm?<div className="es-confirm">
      {confirm==='import'?ui("用文件中的配置替换三个编辑器的快捷键？"):ui("恢复 {} 的默认快捷键？",label)}
      <button type="button" onClick={()=>setConfirm(undefined)}>{ui("取消")}</button>
      <button type="button" onClick={()=>confirm==='reset'?reset():task(async()=>await importEditorShortcuts()?ui("已导入并应用快捷键"):ui("已取消导入"))}><Check size={13}/>{ui("确认")}</button>
    </div>:<p role="status">{feedback||(record?ui("按下组合键，Esc 取消"):ui("点击主键或备用键进行录制。同一编辑器中不允许重复绑定。"))}</p>}
    <div className="es-table">
      <div className="es-row es-caption"><span>{ui("操作")}</span><span>{ui("主键")}</span><span>{ui("备用键")}</span><i/></div>
      {actions.map((a,i)=>{
        const pair=effective(settings,a,ink)
        return <div key={a.id}>
          {a.group!==actions[i-1]?.group&&<h4>{ui(a.group)}</h4>}
          <div className="es-row" data-editor-action={a.id}>
            <span>{ui(a.title)}{a.double&&<small>{doubleHint(settings,a,ink)||ui("可单独指定")}</small>}</span>
            {([0,1] as const).map(slot=>{
              const recording=record?.action.id===a.id&&record.slot===slot
              return <div key={slot} className="es-key">
                <button type="button" disabled={busy} className="es-recorder" data-editor-key={slot}
                  aria-label={ui(a.title)+(slot?ui(" · 备用键"):ui(" · 主键"))} title={displayEditorKey(pair[slot])}
                  data-hotkey-recorder={recording?'true':undefined} data-shortcut-recorder={recording?'true':undefined}
                  onClick={()=>{setConfirm(undefined);setFeedback('');setRecord(recording?undefined:{action:a,slot})}}>
                  {recording?ui("按下组合键…"):pair[slot]?displayEditorKey(pair[slot]):'—'}
                </button>
                <button type="button" className="es-clear" disabled={!pair[slot]||busy} aria-label={ui("清除 {} · {}",ui(a.title),slot?ui("备用键"):ui("主键"))}
                  onClick={()=>assign({action:a,slot},null)}><X size={12}/></button>
              </div>
            })}
            <button type="button" className="es-restore" title={ui("恢复默认")} aria-label={ui("恢复 {}",ui(a.title))} disabled={!settings.bindings[a.id]||busy} onClick={()=>reset(a)}><RotateCcw size={12}/></button>
          </div>
        </div>
      })}
      {!actions.length&&<p>{ui("未找到匹配的快捷键")}</p>}
    </div>
  </section>
}
