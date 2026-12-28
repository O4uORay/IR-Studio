import {tr as ui} from '../../utils/uiLanguage'
import {defaults,type IslandOptions,type Card} from '../data'
import './island.css'

export function IslandSettings({item,patch}:{item:Card;patch:(p:Partial<Card>)=>void}){
  const p={...defaults,...item.island}
  const set=(values:Partial<IslandOptions>)=>patch({island:{...p,...values}})
  function toggle(key:keyof IslandOptions,label:string){
    return <label className="dw-check"><input type="checkbox" data-pref={key} checked={!!p[key]}
      onChange={e=>set({[key]:e.target.checked})}/>{label}</label>
  }
  return <>
    <div className="ir-mini-pair">
      <label>{ui('显示内容')}<select value={p.view} onChange={e=>set({view:e.target.value as IslandOptions['view']})}>
        <option value="all">{ui('我的一天')}</option><option value="agenda">{ui('仅日程')}</option><option value="todo">{ui('仅待办')}</option>
      </select></label>
    </div>
    <div className="ir-mini-pair">
      {toggle('seconds',ui('显示秒数'))}{toggle('hour12',ui('12 小时制'))}
      {toggle('date',ui('显示日期'))}{toggle('weekday',ui('显示星期'))}
      {toggle('progress',ui('显示完成进度'))}{toggle('hideDone',ui('隐藏已完成事项'))}
      {toggle('sortDone',ui('已完成排到底部'))}{toggle('lyrics',ui('岛内单行歌词'))}
    </div>
    <small>{ui('播放时自动显示歌曲。提醒使用随手记铃声，桌面歌词可单独开关。')}</small>
    <div className="ir-mini-pair">
      <label className="dw-check"><input type="checkbox" checked={p.atStart!==false}
        onChange={e=>set({atStart:e.target.checked})}/>{ui('日程开始时展开，即使未设铃声')}</label>
      {toggle('duck',ui('响铃时暂时调低本地音乐'))}
      {toggle('avoidFull',ui('全屏时延后展开'))}
      {p.avoidFull&&toggle('fullSound',ui('全屏时仍响铃'))}
      {toggle('quiet',ui('定时免打扰'))}
    </div>
    {p.quiet&&<div className="ir-mini-pair">
      <label>{ui('开始时间')}<input type="time" value={p.from} onChange={e=>set({from:e.target.value})}/></label>
      <label>{ui('结束时间')}<input type="time" value={p.until} onChange={e=>set({until:e.target.value})}/></label>
    </div>}
  </>
}
