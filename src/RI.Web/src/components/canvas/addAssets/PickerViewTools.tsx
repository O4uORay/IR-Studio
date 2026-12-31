import { ArrowDown, ArrowUp, ArrowDownWideNarrow, LayoutGrid, List } from 'lucide-react'
import { AddCheck, useAddText } from '../AddAssetsShared'
import { nextPickerOrder, type PickerOrder, type PickerView } from '../../../utils/importSelection'

const columns=[
  ['name','名称','按名称'],['modified','修改日期','按修改时间'],
  ['type','类型','按类型'],['size','大小','按大小']
] as const
type Sorting={order:PickerOrder;update:(order:PickerOrder)=>void}
export type ViewProps={view:PickerView;onViewChange:(view:PickerView)=>void}

export function PickerViewTools({order,update,view,onViewChange}:Sorting&ViewProps){
  const t=useAddText()
  const sortLabel=t(columns.find(([key])=>key===order.sort)![2])+' · '+t(order.descending?'降序':'升序')
  return <>
    <label className="ir-pick-sort" title={sortLabel}>
      <ArrowDownWideNarrow size={16}/>
      <select aria-label={sortLabel} value={order.sort+Number(order.descending)}
        onChange={event=>{
          const value=event.currentTarget.value
          const column=columns.find(([key])=>key===value.slice(0,-1))
          if(column)update({sort:column[0],descending:value.endsWith('1')})
        }}>
        {columns.flatMap(([key,,label])=>['升序','降序'].map((dir,i)=>
          <option key={key+i} value={key+i}>{t(label)} · {t(dir)}</option>))}
      </select>
    </label>
    <div className="ir-pick-toggle" role="group" aria-label={t('切换视图')}>
      {([['list','详细信息列表',List],['grid','网格大图',LayoutGrid]] as const).map(([key,label,Icon])=>
        <button key={key} type="button" data-picker-view={key} title={t(label)} aria-label={t(label)}
          aria-pressed={view===key} onClick={()=>{if(view!==key)onViewChange(key)}}><Icon size={16}/></button>)}
    </div>
  </>
}

export function PickerHeading({order,update,checked,disabled,toggle}:Sorting&{
  checked:boolean|'mixed';disabled:boolean;toggle:()=>void
}){
  const t=useAddText()
  const label=t(checked===true?'取消选择当前页':'选择当前页')
  return <div className="ir-pick-columns" role="row">
    <div role="columnheader">
      <button type="button" role="checkbox" aria-checked={checked} title={label} aria-label={label}
        disabled={disabled} className="ir-pick-check" onClick={toggle}><AddCheck checked={checked}/></button>
    </div>
    {columns.map(([key,text,by])=>{
      const active=order.sort===key
      const next=nextPickerOrder(order,key)
      const Arrow=order.descending?ArrowDown:ArrowUp
      return <div key={key} role="columnheader" data-column={key}
        aria-sort={active?(order.descending?'descending':'ascending'):'none'}>
        <button type="button" data-picker-sort={key} title={t(by)+' · '+t(next.descending?'降序':'升序')}
          onClick={()=>update(next)}>{t(text)}{active&&<Arrow size={13}/>}</button>
      </div>
    })}
  </div>
}
