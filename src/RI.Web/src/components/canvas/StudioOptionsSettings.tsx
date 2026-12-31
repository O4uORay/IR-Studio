import { useSyncExternalStore } from 'react'
import { studioOptions } from '../../hooks/useStudioFeature.ts'
import { tr as ui,useInterfaceLanguage } from '../../utils/uiLanguage.ts'
import type { Feature } from '../../utils/studioOptions.ts'
import '../../styles/studio-options.css'

export function StudioOptionsSettings(){
  useInterfaceLanguage()
  const s=useSyncExternalStore(studioOptions.subscribe,studioOptions.read,studioOptions.read)
  const row=(feature:Feature,title:string,description:string)=>(
    <div className="ir-option-row">
      <div>
        <strong>{title}</strong>
        <p id={'ir-option-'+feature}>{description}</p>
      </div>
      <button type="button" role="switch" data-studio-option={feature}
        className={'cs-switch'+(s[feature]?' on':'')} aria-checked={s[feature]} aria-label={title}
        aria-describedby={'ir-option-'+feature} aria-busy={s.busy===feature}
        disabled={!s.ready||!!s.busy} onClick={()=>void studioOptions.set(feature,!s[feature])}/>
    </div>
  )
  return <section className="ir-studio-options" aria-labelledby="ir-studio-options-title">
    <h3 id="ir-studio-options-title">{ui("可选功能")}</h3>
    {row('assistant',ui("AI 助手与 MCP"),
      ui("启用聊天和图片助手。MCP 服务需在「AI 与 MCP」中单独开启。关闭此项会停止助手和 MCP 服务。"))}
    {row('widgets',ui("桌面组件与灵动岛"),
      ui("关闭时保留组件布局和内容，不影响桌面歌词、闹钟与导入进度。"))}
    {s.problem&&<div role="alert">
      {s.problem==='draft'?ui("请先保存或取消桌面组件中的编辑"):
        s.problem==='load'?ui("无法读取可选功能设置"):ui("可选功能设置未保存，请重试")}
      {s.problem==='load'&&<button type="button" className="cs-ghost-btn"
        onClick={()=>void studioOptions.load()}>{ui("重新加载")}</button>}
    </div>}
  </section>
}
