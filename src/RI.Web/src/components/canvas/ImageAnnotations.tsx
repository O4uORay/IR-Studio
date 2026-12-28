import { tr as ui, useInterfaceLanguage } from '../../utils/uiLanguage.ts'
import {useLayoutEffect,useRef,useState} from 'react'
import {Check,ChevronDown,ChevronUp,PencilLine,Plus,RotateCcw,UserRound,X} from 'lucide-react'
import {terms,type Attribution} from '../../utils/imageCharacters'
import '../../styles/image-annotations.css'

type Props={
  note:string;onNote:(s:string)=>void;save:'idle'|'saving'|'error'|'saved';retry:()=>void
  rows?:Attribution[];onRows?:(rows:Attribution[])=>void
}
export function ImageAnnotations({note,onNote,save,retry,rows,onRows}:Props){
  useInterfaceLanguage()
  const [expanded,toggle]=useState(false)
  const box=useRef<HTMLTextAreaElement>(null)
  const [draft,edit]=useState<Attribution>()
  const [before,remember]=useState<Attribution[]>()
  const [open,show]=useState(false)
  useLayoutEffect(()=>{
    const el=box.current
    if(el){el.style.height='auto';el.style.height=Math.min(expanded?Math.max(180,innerHeight*.45):158,el.scrollHeight+4)+'px'}
  },[note,expanded])
  function change(next:Attribution[]){
    remember(rows)
    onRows?.(next)
    edit(undefined)
  }
  const replace=(row:Attribution)=>change(rows?.some(r=>r.id===row.id)?rows.map(r=>r.id===row.id?row:r):[...(rows??[]),row])
  const button=(candidate:boolean)=>edit({id:crypto.randomUUID(),name:'',work:'',aliases:[],tags:[],
    source:candidate?'suggested':'manual',status:candidate?'candidate':'confirmed'})
  return <section className="ir-annotations">
    <div className="ir-memo">
      <header><PencilLine size={14}/><strong>{ui("灵感随记")}</strong><small role="status">
        {save==='error'?<button onClick={retry}>{ui("保存失败 · 重试")}</button>:save==='saving'?ui("保存中…"):save==='saved'?ui("已保存"):''}
      </small><button aria-label={expanded?ui("收起随记"):ui("展开随记")} aria-expanded={expanded} onClick={()=>toggle(!expanded)}>
        {expanded?<ChevronUp size={15}/>:<ChevronDown size={15}/>}</button></header>
      <textarea ref={box} className="cs-inspector-note-input" aria-label={ui("单图便签备注")} rows={3} maxLength={8000}
        value={note} placeholder={ui("随手记一句灵感…")} onKeyDown={e=>e.stopPropagation()} onChange={e=>onNote(e.target.value)}/>
      {(expanded||note.length>7400)&&<small>{note.length} / 8000</small>}
    </div>
    {onRows&&rows&&<div className="ir-people">
      <header><UserRound size={14}/><strong>{ui("图片角色")}</strong><small>{rows.filter(r=>r.status==='confirmed').length||''}</small>
        {before&&<button title={ui("撤销上次角色编辑")} aria-label={ui("撤销上次角色编辑")} onClick={()=>{onRows(before);remember(undefined);edit(undefined)}}><RotateCcw size={13}/></button>}
        <button data-add-person title={ui("添加角色")} aria-label={ui("添加角色")} onClick={()=>button(false)}><Plus size={16}/></button></header>
      {!rows.length&&!draft&&<button className="ir-person-start" onClick={()=>button(false)}>{ui("记录角色、别名与作品")}</button>}
      {rows.filter(r=>r.status!=='rejected'||open).map(r=><div className="ir-person" key={r.id}>
        <button className="ir-person-name" title={ui("编辑角色")} onClick={()=>edit(r)}>
          <b>{r.name}</b>{r.work&&<span> · {r.work}</span>}
          {r.status!=='confirmed'&&<em>{r.status==='candidate'?ui("待确认"):ui("已拒绝")}</em>}
          {!!r.aliases.length&&<small>{r.aliases.join(' / ')}</small>}
          {!!r.tags.length&&<small>{r.tags.map(x=>'#'+x).join('  ')}</small>}
        </button>
        {r.status!=='confirmed'&&<button aria-label={ui("确认角色")} onClick={()=>replace({...r,status:'confirmed'})}><Check size={15}/></button>}
        <button aria-label={r.status==='candidate'?ui("拒绝候选"):ui("移除关联")} onClick={()=>r.status==='candidate'?replace({...r,status:'rejected'}):change(rows.filter(x=>x.id!==r.id))}><X size={14}/></button>
      </div>)}
      {draft?<form key={draft.id} onKeyDown={e=>{e.stopPropagation();if(e.key==='Escape'&&!e.nativeEvent.isComposing)edit(undefined)}}
        onSubmit={e=>{
          e.preventDefault()
          const data=new FormData(e.currentTarget)
          const read=(k:string)=>String(data.get(k)??'').trim()
          if(read('person'))replace({...draft,name:read('person'),work:read('work'),tags:terms(read('tags')),aliases:terms(read('aliases'))})
        }}>
        <label>{ui("角色名")}<input autoFocus required pattern=".*[^ ].*" maxLength={120} name="person" defaultValue={draft.name}/></label>
        <label>{ui("作品")}<input name="work" maxLength={180} defaultValue={draft.work}/></label>
        <label>{ui("别名")}<input name="aliases" placeholder={ui("用逗号分隔")} defaultValue={draft.aliases.join('，')}/></label>
        <label>{ui("标签")}<input name="tags" placeholder={ui("用逗号分隔")} defaultValue={draft.tags.join('，')}/></label>
        <footer><button type="button" onClick={()=>edit(undefined)}>{ui("取消")}</button>
          <button type="submit">{draft.status==='candidate'?ui("保存候选"):ui("保存角色")}</button></footer>
      </form>:<footer><button data-candidate onClick={()=>button(true)}>{ui("添加待确认角色")}</button>
        {rows.some(r=>r.status==='rejected')&&<button onClick={()=>show(!open)}>{open?ui("收起"):ui("查看已拒绝")}</button>}</footer>}
    </div>}
  </section>
}
