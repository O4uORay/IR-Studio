import {useRef, useState, type ReactNode} from 'react'
import {Bell, CalendarDays, Check, ChevronDown, Clock3, Link2, Plus, Repeat2, TriangleAlert, X} from 'lucide-react'
import {tr as ui, useInterfaceLanguage} from '../utils/uiLanguage'
import {addDays, dateKey, isDay, leads, localDate, rules, type Entry} from './calendar'
import {leadText, repeatText} from './entryTools'
import {daysUntil, overlappingEntries, type Proposal} from './quickPlan'

type Edit=(patch:Partial<Proposal>)=>void
type Props={row:Proposal; rows:Proposal[]; events:Entry[]; change:Edit}

function dateLabel(day:string,lang:string){
  if(!isDay(day))return ui('日期')
  const today=dateKey()
  const relative=day===today?ui('今天'):day===addDays(today,1)?ui('明天'):day===addDays(today,-1)?ui('昨天'):''
  const date=localDate(day).toLocaleDateString(lang==='en'?'en-US':'zh-CN',{
    year:day.slice(0,4)===today.slice(0,4)?undefined:'numeric',month:'short',day:'numeric'
  })
  return relative?relative+' · '+date:date
}

function Choice({icon,children}:{icon?:ReactNode;children:ReactNode}){
  return <label className="qp-choice">{icon}{children}<ChevronDown size={12} aria-hidden="true"/></label>
}

function TimeRange({row,change}:{row:Proposal;change:Edit}){
  const [adding,setAdding]=useState(false)
  const visible=!!row.end||adding
  const startInput=useRef<HTMLInputElement>(null)
  return <div className="qp-clock">
    <div className="qp-begin">
      <button type="button" className="qp-time-picker" aria-label={ui('选择开始时间')} onClick={()=>{
        startInput.current?.focus()
        startInput.current?.showPicker?.()
      }}><Clock3 size={14}/></button>
      <input ref={startInput} type="time" aria-label={ui('开始时间')} value={row.start}
        onChange={e=>{
          const start=e.target.value
          if(!start)setAdding(false)
          change({start,end:start?row.end:''})
        }}/>
    </div>
    {!row.start?<small>{ui('全天')}</small>:visible?
      <><span>–</span>
        <input autoFocus={adding} type="time" aria-label={ui('结束时间')} value={row.end}
          onChange={e=>change({end:e.target.value})}/>
        {row.end&&row.end<row.start&&<small title={ui('次日')}>+1</small>}
        <button type="button" className="qp-remove" title={ui('移除结束时间')} aria-label={ui('移除结束时间')}
          onClick={()=>{setAdding(false);change({end:''})}}><X size={13}/></button>
      </>:<button type="button" className="qp-add-end" onClick={()=>setAdding(true)}><Plus size={13}/>{ui('结束时间')}</button>}
  </div>
}

function ConflictNote({hits}:{hits:Entry[]}){
  return <details className="qp-conflict">
    <summary>
      <TriangleAlert size={14}/>
      <span>{ui('时间重叠 · {}',hits.map(h=>h.title).join(' / '))}</span>
      <ChevronDown size={13}/>
    </summary>
    {hits.map(e=><div key={e.id}><time>{e.start}{!e.point&&' – '+(e.end<e.start?ui('次日')+' ':'')+e.end}</time>{e.title}</div>)}
  </details>
}

export function ProposalRow({row,rows,events,change}:Props){
  const lang=useInterfaceLanguage()
  const types={event:ui('日程事项'),task:ui('待办事项'),birthday:ui('生日倒计时'),log:ui('日志条目')}
  const parent=rows.find(r=>r.include&&r.type==='event'&&r.id===row.parent)
  const hits=row.include?overlappingEntries(row,events):[]
  const timed=row.type==='event'
  const birthday=row.type==='birthday'
  return <article className="qp-row" data-kind={row.type} data-included={row.include}>
    <input className="qp-check" type="checkbox" aria-label={ui('添加这一项')} checked={row.include}
      onChange={e=>change({include:e.target.checked})}/>
    <div className="qp-item">
      <div className="qp-line">
        <Choice>
          <select aria-label={ui('类型')} value={row.type} onChange={e=>{
            const type=e.target.value as Proposal['type']
            change({type,confirm:type==='birthday',parent:undefined,lead:-1,repeat:'once',start:'',end:''})
          }}>
            {Object.entries(types).map(([value,name])=><option key={value} value={value}>{name}</option>)}
          </select>
        </Choice>
        <input className="qp-title" aria-label={ui('内容')} value={row.title} onChange={e=>change({title:e.target.value})}/>
      </div>
      {row.include&&<>
        <div className="qp-meta">
          {!parent&&<label className="qp-day">
            <CalendarDays size={14}/><span>{dateLabel(row.day,lang)}</span>
            <input aria-label={ui('日期')} type="date" min="1000-01-01" max="9999-12-31" value={row.day}
              onClick={e=>e.currentTarget.showPicker?.()} onChange={e=>change({day:e.target.value})}/>
          </label>}
          {timed&&<TimeRange row={row} change={change}/>}
          {birthday&&isDay(row.day)&&<small>{ui('还有 {} 天',daysUntil(dateKey(),row.day))}</small>}
          {row.type==='task'&&<Choice icon={<Link2 size={14}/>}>
            <select aria-label={ui('跟哪件事一起办')} value={parent?.id??''}
              onChange={e=>change({parent:e.target.value||undefined,day:parent?.day??row.day})}>
              <option value="">{ui('独立待办')}</option>
              {rows.filter(r=>r.include&&r.type==='event'&&r.repeat==='once').map(r=>
                <option key={r.id} value={r.id}>{ui('跟随 {}',r.title)}</option>)}
            </select>
          </Choice>}
          {(timed||birthday)&&<>
            <Choice icon={<Repeat2 size={14}/>}>
              <select aria-label={ui('重复')} value={row.repeat} onChange={e=>change({repeat:e.target.value as Entry['repeat']})}>
                {(birthday?['once','yearly'] as const:rules).map(v=><option value={v} key={v}>{v==='once'&&lang==='en'?ui('仅一次'):repeatText(v)}</option>)}
              </select>
            </Choice>
            <Choice icon={<Bell size={14}/>}>
              <select aria-label={ui('提醒')} value={row.lead} onChange={e=>change({lead:Number(e.target.value)})}>
                {leads.map(v=><option value={v} key={v}>{!row.start&&v===0?ui('当天上午 9 点'):lang==='en'&&v>0&&v<1440?ui('提前 {} 分',v):leadText(v)}</option>)}
              </select>
            </Choice>
          </>}
        </div>
        {row.type==='task'&&<small>{ui('保存到随手记，可在当天勾选。未指定时间，不设提醒。')}</small>}
        {hits.length>0&&<ConflictNote hits={hits}/>}
        {row.confirm&&<button type="button" className="qp-confirm" onClick={()=>change({confirm:false})}><Check size={14}/>{birthday?ui('确认生日日期'):ui('确认这项理解')}</button>}
      </>}
    </div>
  </article>
}
