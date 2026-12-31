import {useEffect,useLayoutEffect,useRef,useState,type ReactNode} from 'react'
import {CalendarDays,Clock3} from 'lucide-react'
import { tr as localLabel, useInterfaceLanguage} from '../utils/uiLanguage'
import {parsePlan,daysUntil} from './quickPlan'
import {dateKey} from './calendar'

// Read-only hints share the same date rules as the confirmation list.
type Hint={text:string;selected?:string;day:string;offset:number;time:string;more:number;uncertain:boolean}

export function TimePreview({text,day,children,active}:{text:string;day?:string;children:ReactNode;active:boolean}){
  const wrap=useRef<HTMLDivElement>(null)
  const highlight=useRef<HTMLDivElement>(null)
  const en=useInterfaceLanguage()==='en'
  const [hint,set]=useState<Hint>()
  useEffect(()=>{
    if(!active||!text.trim()){set(undefined);return}
    const timer=setTimeout(()=>{
      const now=new Date()
      const rows=parsePlan(text,now,day)
      const item=rows.find(row=>row.type==='event'&&row.start)
      if(!item||rows.length>32){set(undefined);return}
      set({text,selected:day,day:item.day,offset:daysUntil(dateKey(now),item.day),uncertain:item.confirm,
        time:item.start+(item.end?' – '+item.end:''),more:rows.length-1})
    },180)
    return ()=>clearTimeout(timer)
  },[text,day,active])
  const current=active&&hint?.text===text&&hint.selected===day?hint:undefined
  // Only paint a highlight on recognized, unambiguous input. The textarea
  // remains the sole text and caret owner, including during IME composition.
  const showMark=current&&!current.uncertain&&!current.more&&document.documentElement.dataset.sheetTone==='light'
  useLayoutEffect(()=>{
    const area=wrap.current?.querySelector('textarea'),layer=highlight.current
    if(!showMark||!area||!layer)return
    const sync=()=>{layer.style.width=area.clientWidth+'px';layer.scrollTop=area.scrollTop}
    sync()
    const ro=new ResizeObserver(sync)
    ro.observe(area)
    area.addEventListener('scroll',sync)
    return ()=>{area.removeEventListener('scroll',sync);ro.disconnect()}
  },[showMark,text])
  return <>
    <div ref={wrap} className="qp-draft">
      {showMark&&<div aria-hidden="true" className="qp-highlight" ref={highlight}>
        {text.split(/(今天|明天|明早|后天|(?:下周|周|星期)[一二三四五六日天]|(?:上午|下午|早上|晚上|中午)?[一二两三四五六七八九十\d]{1,3}\s*(?:点半?|时|[:：]\d{2})(?:\s*(?:到|至|[-–])\s*[一二两三四五六七八九十\d]{1,3}\s*(?:点半?|时|[:：]\d{2}))?|\b(?:today|tomorrow|\d{1,2}\s*[ap]m)\b)/ig)
          .map((piece,i)=>i%2?<mark key={i}>{piece}</mark>:piece)}{'\u200b'}
      </div>}
      {children}
    </div>
    {current&&<HintLine hint={current} en={en}/>}
  </>
}

function HintLine({hint,en}:{hint:Hint;en:boolean}){
  const label=hint.offset===0?(en?'Today':localLabel('今天')):hint.offset===1?(en?'Tomorrow':localLabel('明天')):hint.day
  return <div className="qp-time-hint" role="status" aria-live="polite">
    <span title={hint.day}><CalendarDays size={15}/>{label}</span>
    <span><Clock3 size={15}/>{hint.time}</span>
    {hint.uncertain&&<small>{en?'Check date and time':localLabel('请核对时间')}</small>}
    {hint.more>0&&<small>{en?'+'+hint.more+' more':localLabel('另有 {} 项',hint.more)}</small>}
  </div>
}
