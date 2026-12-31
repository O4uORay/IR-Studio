import { tr as ui, useInterfaceLanguage as useUiLocale } from '../../utils/uiLanguage.ts'
import { useEffect, useState } from 'react'
import {
  assignHotkey, displayHotkey, DEFAULT_RADIAL, type RadialMode, GLOBAL_HOTKEY_ACTIONS, HOTKEY_ACTIONS, HOTKEYS,
  hotkeyChord, restoreHotkey, type GlobalHotkeyAction, type GlobalHotkeyStatus,
  type HotkeyAction, type HotkeySettings
} from '../../utils/hotkeyRegistry'
import '../../styles/hotkey-settings.css'

export function HotkeySettingsPanel({ settings, status, onChange }: {
  settings: HotkeySettings
  status: GlobalHotkeyStatus
  onChange: (settings: HotkeySettings) => void
}) {
  useUiLocale()

  const radial = settings.radial ?? DEFAULT_RADIAL
  const [recording, setRecording] = useState<HotkeyAction>()
  const [feedback, setFeedback] = useState('')

  useEffect(() => {
    if (!recording) return
    function capture(event: KeyboardEvent) {
      if (event.repeat || event.isComposing) return
      if (event.code === 'Escape' && !event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey) {
        event.preventDefault()
        event.stopImmediatePropagation()
        setRecording(undefined)
        setFeedback(ui("已取消录制"))
        return
      }
      const chord = hotkeyChord(event)
      if (!chord) return
      event.preventDefault()
      event.stopImmediatePropagation()
      const next = assignHotkey(settings, recording!, chord)
      if (next.conflict) {
        setFeedback(ui("该组合已分配给「") + HOTKEYS[next.conflict].label + ui("」。当前设置已保留。"))
      } else if (next.invalid) {
        setFeedback(ui("系统全局快捷键至少需要 Ctrl、Alt 或 Win 中的一个修饰键。"))
      } else {
        onChange(next.settings)
        setRecording(undefined)
        setFeedback(ui("已保存「") + HOTKEYS[recording!].label + '」')
      }
    }
    window.addEventListener('keydown', capture, true)
    return () => window.removeEventListener('keydown', capture, true)
  }, [recording, settings, onChange])

  function renderGroup(title: string, actions: HotkeyAction[], global: boolean) {
    return <section className="cs-hotkey-group" aria-label={title}>
      <h3>{title}</h3>
      {actions.map(action => {
        const definition = HOTKEYS[action]
        const registration = global ? status[action as GlobalHotkeyAction]?.status : undefined
        const hint = registration === 'occupied' ? ui("组合键已被系统或其他应用占用")
          : registration === 'invalid' ? ui("Windows 无法注册此组合键")
          : registration === 'unavailable' ? ui("系统快捷键服务不可用") : ''
        return <div className="cs-hotkey-row" key={action} data-hotkey-action={action}>
          <div><strong>{definition.label}</strong>{hint && <span className="cs-hotkey-hint">{hint}</span>}</div>
          <div className="cs-hotkey-buttons">
            <button type="button" className="cs-ghost-btn cs-hotkey-recorder"
              data-hotkey-recorder={recording === action || undefined}
              aria-label={definition.label + ui("：录制快捷键")}
              onClick={() => {
                setRecording(previous => previous === action ? undefined : action)
                setFeedback('')
              }}
              onBlur={() => setRecording(current => current === action ? undefined : current)}>
              {recording === action ? ui("请按键 · Esc 取消") : displayHotkey(settings, action) || (action === 'radial' ? ui("鼠标中键") : ui("未绑定"))}
            </button>
            {action !== 'radial' && <button type="button" className="cs-ghost-btn" aria-label={definition.label + ui("：解绑")}
              onClick={() => {
                onChange(assignHotkey(settings, action, null).settings)
                setFeedback(ui("已解绑「") + definition.label + '」')
              }}>{ui("解绑")}</button>}
            <button type="button" className="cs-ghost-btn" aria-label={definition.label + ui("：恢复默认")}
              onClick={() => {
                const next = restoreHotkey(settings, action)
                if (next.conflict) setFeedback(ui("默认组合已分配给「") + HOTKEYS[next.conflict].label + '」。')
                else {
                  onChange(next.settings)
                  setFeedback(ui("已恢复「") + definition.label + '」')
                }
              }}>{ui("默认")}</button>
          </div>
        </div>
      })}
    </section>
  }

  return <div className="cs-hotkey-panel">
    <div className="cs-hotkey-header">
      <p>{ui("点击键位开始录制。编辑文本时保留原生输入。")}</p>
      <button type="button" className="cs-ghost-btn" onClick={() => {
        onChange({ ...settings, bindings: {} })
        setFeedback(ui("已恢复全部默认组合"))
      }}>{ui("恢复全部默认")}</button>
    </div>
    <p className="cs-hotkey-feedback" role="status">{feedback}</p>
    {renderGroup(ui("快捷轮盘"), ['radial'], false)}
    <div className="cs-hotkey-row">
      <label><input type="checkbox" data-radial-enable checked={radial.enabled}
        onChange={e => onChange({ ...settings, radial: { ...radial, enabled: e.currentTarget.checked } })} /> {ui("启用轮盘")}</label>
      <label>{ui("操作方式")} <select data-radial-mode className="cs-ghost-btn" value={radial.mode}
        disabled={!radial.enabled}
        onChange={e => onChange({ ...settings, radial: { ...radial, mode: e.currentTarget.value as RadialMode } })}>
        <option value="both">{ui("按住甩选或轻点唤起")}</option>
        <option value="hold">{ui("按住甩选")}</option>
        <option value="click">{ui("轻点唤起")}</option>
      </select></label>
    </div>
    <span className="cs-hotkey-hint">{ui("按住后向目标滑动并松开，或轻点后单击选项。点击中心或按 Esc 取消。")}</span>
    <span className="cs-hotkey-hint">{ui("录制快捷键可替代鼠标中键。恢复默认可重新使用中键。")}</span>
    {renderGroup(ui("软件内快捷键"), HOTKEY_ACTIONS.filter(action => action !== 'radial' && !action.startsWith('global.')), false)}
    {renderGroup(ui("系统全局快捷键"), GLOBAL_HOTKEY_ACTIONS, true)}
  </div>
}
