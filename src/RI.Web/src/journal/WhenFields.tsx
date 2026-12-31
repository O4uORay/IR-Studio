import {Bell,CalendarDays,Repeat2} from 'lucide-react'
import {uiDateLocale,tr as ui,useInterfaceLanguage} from '../utils/uiLanguage'
import {addDays,dateKey,isDay,leads,localDate,nextAlert,nextDate,pad,rules,type Entry} from './calendar'
import {clock,minutes,spanMinutes,startAt} from './timing'
import {leadText,repeatText} from './entryTools'

function lengthText(n:number){
  const h=Math.floor(n/60),m=n%60
  return [h?ui('{} 小时',h):'',m?ui('{} 分钟',m):''].filter(Boolean).join(' ')
}
type Props={draft:Entry;one:boolean;patch:(v:Partial<Entry>)=>void}
export function WhenFields({draft:e,one,patch}:Props){
  const lang=useInterfaceLanguage()
  const today=dateKey(), event=e.kind==='event', active=isDay(e.day)
  const locale=uiDateLocale()
  const format=(d:string)=>localDate(d).toLocaleDateString(locale,{month:'short',day:'numeric',weekday:'short'})
  const span=spanMinutes(e)
  const alert=active && e.lead>=0 && e.start && (!e.until||isDay(e.until))
    ?nextAlert({...e,since:Date.now()},Date.now()):null
  const trigger=alert?new Date(alert.triggerAt):null
  const presets=event?[0,1,2]:[0,-1,-2]
  const names=[ui('今天'),event?ui('明天'):ui('昨天'),event?ui('后天'):ui('前天')]
  const first=active?nextDate(e,e.day):null
  return <>
    <div className="jr-when">
      <label className="jr-date-field"><CalendarDays size={16}/>{active?(e.day.slice(0,4)===today.slice(0,4)?'':e.day.slice(0,4)+' ')+format(e.day):ui('日期')}
        <input aria-label={ui('日期')} required type="date" min="1000-01-01" max="9999-12-31" value={e.day}
          onChange={ev=>patch({day:ev.target.value})} onClick={ev=>ev.currentTarget.showPicker?.()}/>
      </label>
      <div className="jr-choices">{presets.map((d,i)=><button key={d} type="button" aria-pressed={e.day===addDays(today,d)}
        onClick={()=>patch({day:addDays(today,d)})}>{names[i]}</button>)}</div>
      {event&&<label className="jr-all"><input type="checkbox" checked={!!e.allDay}
        onChange={ev=>patch({allDay:ev.target.checked,point:false})}/>{ui('全天')}</label>}
    </div>
    {event&&<>
      {!e.allDay&&<>
        <div className="jr-fields jr-times">
          <label>{ui('几点开始')}<input required type="time" value={e.start} onChange={ev=>patch(startAt(e,ev.target.value))}/></label>
          {!e.point&&<label>{e.end&&e.end<e.start?ui('结束时间（次日）'):ui('几点结束')}<input required type="time" value={e.end} onChange={ev=>patch({end:ev.target.value})}/></label>}
          {!e.point&&<div className="jr-total">{e.end<e.start&&active&&<strong>{ui('次日')} · {format(addDays(e.day,1))}</strong>}
            {span>0?ui('共 {}',lengthText(span)):ui('请检查日期和时间')}</div>}
          <label className="jr-point"><input type="checkbox" checked={!!e.point} onChange={ev=>patch({point:ev.target.checked})}/>{ui('只记开始时间')}</label>
        </div>
        {!e.point&&<div className="jr-choices">
          <button type="button" onClick={()=>{const d=new Date();patch({...startAt(e,pad(d.getHours())+':'+pad(d.getMinutes())),day:today})}}>{ui('现在开始')}</button>
          {[30,60,120].map(n=><button type="button" key={n} aria-pressed={span===n} disabled={!e.start}
            onClick={()=>patch({end:clock(minutes(e.start)+n)})}>{lengthText(n)}</button>)}
          <button type="button" onClick={ev=>{
            const end=ev.currentTarget.closest('fieldset')?.querySelectorAll<HTMLInputElement>('input[type=time]')[1]
            end?.focus()
            end?.showPicker?.()
          }}>{ui('自定义')}</button>
        </div>}
      </>}
      <div className="jr-fields">
        {!one&&<label><span><Repeat2 size={13}/>{ui('多久重复一次')}</span>
          <select value={e.repeat} disabled={!!e.todoId} onChange={ev=>patch({repeat:ev.target.value as Entry['repeat'],until:'',skip:ev.target.value==='once'?[]:e.skip})}>
            {rules.map(r=><option value={r} key={r}>{repeatText(r)}</option>)}
          </select>
        </label>}
        {e.repeat!=='once'&&<label>{ui('重复至（可选）')}<input type="date" min={e.day} max="9999-12-31" value={e.until} onChange={ev=>patch({until:ev.target.value})}/></label>}
        <label><span><Bell size={13}/>{ui('什么时候提醒')}</span>
          <select value={e.lead} disabled={!!e.todoId} onChange={ev=>patch({lead:Number(ev.target.value),quietStart:Number(ev.target.value)<0})}>
            {leads.map(v=><option value={v} key={v}>{v===0&&e.allDay?ui('当天上午 9 点'):leadText(v)}</option>)}
          </select>
        </label>
      </div>
      {(e.todoId||e.lead>=0||(first&&first!==e.day)||e.repeat==='monthly'||e.repeat==='yearly')&&<div className="jr-explain" aria-live="polite">
        {first&&first!==e.day&&<span>{ui('首次安排在 {}',format(first))}{e.lead>=0?' · ':''}</span>}
        {e.todoId?ui('提醒由原待办管理'):e.lead<0?null:trigger?
          ui('将在 {} {} 提醒你',format(dateKey(trigger)),pad(trigger.getHours())+':'+pad(trigger.getMinutes())):ui('提醒时间已过，请调整时间或关闭提醒')}
        {e.lead>=0&&<span> · {ui('IR 运行时有效')}</span>}
        {(e.repeat==='monthly'||e.repeat==='yearly')&&<span>{e.lead>=0||first&&first!==e.day?' · ':''}{ui('缺少对应日期时跳过')}</span>}
      </div>}
      {e.lead<0&&!e.allDay&&<label className="jr-all">
        <input type="checkbox" checked={!e.quietStart} onChange={ev=>patch({quietStart:!ev.target.checked})}/>
        {ui('允许灵动岛在开始时静默展开')}
      </label>}
    </>}
  </>
}
