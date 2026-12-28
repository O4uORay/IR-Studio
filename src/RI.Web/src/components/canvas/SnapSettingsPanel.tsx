import { tr as ui, useInterfaceLanguage as useUiLocale } from '../../utils/uiLanguage.ts'
import { useCallback, useEffect, useState } from 'react'
import {
  Camera,
  ChevronDown,
  ChevronRight,
  FolderOpen,
  Pin,
  RotateCcw,
  Shield,
  Sliders,
  Trash2,
  X
} from 'lucide-react'
import { invoke } from '../../bridge'

export type SnapCommandItem = {
  id: string
  title: string
  scope: string
  key: number
  label: string
  defaultKey: number
  defaultLabel: string
  enabled: boolean
}

export type SnapConfigDto = {
  folder: string
  resident: boolean
  follow: boolean
  exitWithIR: boolean
  notifications: boolean
  sound: boolean
  history: boolean
  limit: number
  days: number
  method: number
  pinCount: number
  isPreviewChannel?: boolean
  allowPreviewGlobalHotkeys?: boolean
  globalHotkeysAllowed?: boolean
  hotkeyActive?: boolean
  hotkeyRegisteredCount?: number
  hotkeyError?: string | null
  lastDiag: string
  commands: SnapCommandItem[]
}

const PRIMARY_IDS = ['capture', 'paste', 'show'] as const

const PRIMARY_DESC: Record<string, string> = {
  get capture() { return ui("自动识别窗口 · 双击直接复制 · 拖动自由框选") },
  get paste() { return ui("将剪贴板中的图片悬浮置顶，便于临摹与对照") },
  get show() { return ui("一键隐藏或恢复桌面上的全部悬浮贴图") }
}

const ENGINE_OPTIONS = [
  { value: 0, get label() { return ui("自动（推荐）") } },
  { value: 1, get label() { return ui("BitBlt（经典桌面）") } },
  { value: 2, get label() { return ui("DXGI（高性能全屏）") } },
  { value: 3, get label() { return ui("WGC（现代窗口捕获）") } },
  { value: 4, get label() { return ui("PrintWindow（兼容回退）") } }
]

function eventToWinFormsKey(e: KeyboardEvent): number | null {
  const code = e.code
  // Ignore pure modifier presses
  if (/^(Control|Shift|Alt|Meta)(Left|Right)$/.test(code)) return null
  let vk = 0
  if (code.startsWith('Key') && code.length === 4) {
    vk = code.charCodeAt(3)
  } else if (code.startsWith('Digit') && code.length === 6) {
    vk = code.charCodeAt(5)
  } else if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) {
    vk = 111 + Number(code.slice(1))
  } else if (code === 'Space') vk = 32
  else if (code === 'Enter') vk = 13
  else if (code === 'Tab') vk = 9
  else if (code === 'Delete') vk = 46
  else if (code === 'Backspace') vk = 8
  else if (code === 'Insert') vk = 45
  else if (code === 'Home') vk = 36
  else if (code === 'End') vk = 35
  else if (code === 'PageUp') vk = 33
  else if (code === 'PageDown') vk = 34
  else if (code === 'Minus') vk = 189
  else if (code === 'Equal') vk = 187
  else if (code === 'BracketLeft') vk = 219
  else if (code === 'BracketRight') vk = 221
  else if (code === 'Semicolon') vk = 186
  else if (code === 'Quote') vk = 222
  else if (code === 'Comma') vk = 188
  else if (code === 'Period') vk = 190
  else if (code === 'Slash') vk = 191
  else if (code === 'Backquote') vk = 192
  else if (code === 'Backslash') vk = 220
  if (!vk) return null

  let mods = 0
  if (e.shiftKey) mods |= 0x10000 // Keys.Shift
  if (e.ctrlKey) mods |= 0x20000  // Keys.Control
  if (e.altKey) mods |= 0x40000   // Keys.Alt
  return vk | mods
}

function formatKeyBadge(item: SnapCommandItem): string {
  if (!item.enabled) return ui("已禁用")
  if (!item.key || item.label === '未设置') return ui("未设置")
  return item.label.replace(/\+/g, ' + ')
}

export function SnapSettingsPanel() {
  useUiLocale()

  const [config, setConfig] = useState<SnapConfigDto | null>(null)
  const [recordingId, setRecordingId] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string; forId?: string } | null>(null)
  const [moreKeysOpen, setMoreKeysOpen] = useState(false)
  const [advancedOpen, setAdvancedOpen] = useState(false)

  const loadConfig = useCallback(async () => {
    try {
      const dto = await invoke<SnapConfigDto>('snapGetConfig')
      if (dto) setConfig(dto)
    } catch {
      // Safe fallback preview state in browser-only dev mode
      setConfig({
        folder: 'Pictures\\IR Snap',
        resident: true,
        follow: true,
        exitWithIR: true,
        notifications: false,
        sound: false,
        history: false,
        limit: 20,
        days: 7,
        method: 0,
        pinCount: 0,
        lastDiag: ui("本次会话尚未触发屏幕捕获"),
        commands: [
          { id: 'capture', title: ui("截图"), scope: '全局', key: 0x40045, label: 'Alt+E', defaultKey: 0x40045, defaultLabel: 'Alt+E', enabled: true },
          { id: 'paste', title: ui("贴图"), scope: '全局', key: 0, label: ui("未设置"), defaultKey: 0, defaultLabel: ui("未设置"), enabled: true },
          { id: 'show', title: ui("显示 / 隐藏全部贴图"), scope: '全局', key: 0, label: ui("未设置"), defaultKey: 0, defaultLabel: ui("未设置"), enabled: true },
          { id: 'full', title: ui("全屏截图"), scope: '全局', key: 0, label: ui("未设置"), defaultKey: 0, defaultLabel: ui("未设置"), enabled: true },
          { id: 'delay', title: ui("延迟 3 秒"), scope: '全局', key: 0, label: ui("未设置"), defaultKey: 0, defaultLabel: ui("未设置"), enabled: true },
          { id: 'repeat', title: ui("上次区域"), scope: '全局', key: 0, label: ui("未设置"), defaultKey: 0, defaultLabel: ui("未设置"), enabled: true }
        ]
      })
    }
  }, [])

  useEffect(() => {
    void loadConfig()
  }, [loadConfig])

  const savePatch = useCallback(async (patch: Record<string, unknown>, okText?: string, forId?: string) => {
    try {
      const res = await invoke<{ ok: boolean; error?: string; config?: SnapConfigDto }>('snapSaveConfig', patch)
      if (res?.config) setConfig(res.config)
      if (res?.ok) {
        if (okText) setFeedback({ kind: 'ok', text: okText, forId })
      } else {
        setFeedback({ kind: 'err', text: res?.error || ui("保存失败，已保留原设置"), forId })
      }
    } catch (e) {
      setFeedback({ kind: 'err', text: e instanceof Error ? e.message : ui("保存失败"), forId })
    }
  }, [])

  useEffect(() => {
    if (!recordingId) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat || e.isComposing) return
      e.preventDefault()
      e.stopImmediatePropagation()
      if (e.code === 'Escape' && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) {
        setRecordingId(null)
        setFeedback(null)
        return
      }
      const keyVal = eventToWinFormsKey(e)
      if (keyVal == null) return
      const targetId = recordingId
      setRecordingId(null)
      const okMsg = (config?.isPreviewChannel && !config?.allowPreviewGlobalHotkeys)
        ? ui("快捷键已保存。启用全局热键后，可以在其他应用中使用。")
        : ui("快捷键已立即保存生效")
      void savePatch({ keysById: { [targetId]: { key: keyVal, enabled: true } } }, okMsg, targetId)
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [recordingId, savePatch, config?.isPreviewChannel, config?.allowPreviewGlobalHotkeys])

  if (!config) {
    return <div className="d04-snap-loading">{ui("正在读取截图与贴图配置…")}</div>
  }

  const primaryItems = PRIMARY_IDS
    .map(id => config.commands.find(c => c.id === id))
    .filter((c): c is SnapCommandItem => Boolean(c))

  const secondaryGlobal = config.commands.filter(c => c.scope === '全局' && !PRIMARY_IDS.includes(c.id as (typeof PRIMARY_IDS)[number]))
  const secondaryLocal = config.commands.filter(c => c.scope !== '全局')

  const renderKeyRow = (item: SnapCommandItem, primary: boolean) => {
    const isRec = recordingId === item.id
    const isErr = feedback?.kind === 'err' && feedback.forId === item.id
    const isSet = item.enabled && item.key !== 0
    return (
      <div key={item.id} className={`d04-key-row ${primary ? 'is-primary' : ''} ${isErr ? 'has-error' : ''}`}>
        <div className="d04-key-info">
          <div className="d04-key-title">
            <span>{ui(item.title)}</span>
            {item.id === 'capture' && <span className="d04-tag">{ui("推荐")}</span>}
            {!item.enabled && <span className="d04-tag muted">{ui("已禁用")}</span>}
          </div>
          {primary && PRIMARY_DESC[item.id] && (
            <div className="d04-key-desc">{PRIMARY_DESC[item.id]}</div>
          )}
          {isErr && <div className="d04-key-err">{feedback.text}</div>}
        </div>
        <div className="d04-key-actions">
          <div className="d04-key-micros">
            <button
              type="button"
              className="d04-micro-btn"
              title={item.enabled ? ui("禁用此快捷键") : ui("启用此快捷键")}
              onClick={() => void savePatch({ keysById: { [item.id]: { key: item.key, enabled: !item.enabled } } }, item.enabled ? ui("已禁用「{}」", ui(item.title)) : ui("已启用「{}」", ui(item.title)), item.id)}
            >
              {item.enabled ? ui("禁用") : ui("启用")}
            </button>
            {item.key !== 0 && (
              <button
                type="button"
                className="d04-micro-btn"
                title={ui("清除快捷键")}
                onClick={() => void savePatch({ keysById: { [item.id]: { key: 0, enabled: true } } }, ui("已清除「{}」", ui(item.title)), item.id)}
              >
                <X size={12} />
              </button>
            )}
            {item.key !== item.defaultKey && (
              <button
                type="button"
                className="d04-micro-btn"
                title={ui("恢复默认（{}）", ui(item.defaultLabel))}
                onClick={() => void savePatch({ keysById: { [item.id]: { key: item.defaultKey, enabled: true } } }, ui("已恢复「{}」默认键位", ui(item.title)), item.id)}
              >
                <RotateCcw size={12} />
              </button>
            )}
          </div>
          <button
            type="button"
            className={`d04-key-pill ${isRec ? 'recording' : ''} ${isSet ? 'bound' : 'empty'}`}
            onClick={() => {
              setRecordingId(prev => (prev === item.id ? null : item.id))
              setFeedback(null)
            }}
            onBlur={() => setRecordingId(prev => (prev === item.id ? null : prev))}
          >
            {isRec ? ui("请按组合键 · Esc 取消") : formatKeyBadge(item)}
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="d04-snap-settings">
      {/* Compact hero action strip */}
      <div className="d04-snap-hero">
        <div className="d04-snap-hero-copy">
          <strong>{ui("截图与贴图")}</strong>
          <span>{ui("统一内置于 IR Studio，无需记住复杂模式。按下快捷键即可自动识窗、双击复制或自由框选。")}</span>
        </div>
        <div className="d04-snap-hero-btns">
          <button
            type="button"
            className="d04-btn-primary"
            onClick={() => void invoke('snapRun', { action: 'capture' })}
          >
            <Camera size={14} />{ui("立即截图")}
          </button>
          <button
            type="button"
            className="d04-btn-ghost"
            onClick={() => void invoke('snapRun', { action: 'paste' })}
          >
            <Pin size={14} />{ui("剪贴板贴图")}
          </button>
        </div>
      </div>

      {config.isPreviewChannel && (
        <div
          className={`d04-banner ${config.allowPreviewGlobalHotkeys ? 'ok' : ''}`}
          role="status"
          data-snap-channel-banner="true"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            padding: '10px 12px',
            borderRadius: 10,
            border: '1px solid var(--border-subtle)',
            background: config.allowPreviewGlobalHotkeys
              ? 'color-mix(in srgb, var(--accent) 10%, var(--surface-panel))'
              : 'color-mix(in srgb, var(--surface-input) 80%, transparent)'
          }}
        >
          <div style={{ display: 'grid', gap: 3, fontSize: 12 }}>
            <strong>
              {config.allowPreviewGlobalHotkeys
                ? ui("全局快捷键已启用（已注册 {} 项）", config.hotkeyRegisteredCount ?? 0)
                : ui("全局快捷键已关闭，仍可使用上方按钮")}
            </strong>
            <span style={{ color: 'var(--text-secondary)', fontSize: 11.5 }}>
              {config.allowPreviewGlobalHotkeys
                ? ui("如果快捷键已被另一个窗口占用，IR 会提示冲突并保留原有绑定。")
                : ui("可以直接点「立即截图」或「剪贴板贴图」，也可以启用全局快捷键。")}
            </span>
          </div>
          <button
            type="button"
            className={config.allowPreviewGlobalHotkeys ? 'd04-btn-ghost' : 'd04-btn-primary'}
            style={{ flexShrink: 0 }}
            data-snap-toggle-preview-hotkeys="true"
            onClick={() => {
              const next = !config.allowPreviewGlobalHotkeys
              void savePatch(
                { allowPreviewGlobalHotkeys: next },
                next ? ui("已启用系统全局快捷键") : ui("已关闭系统全局快捷键")
              )
            }}
          >
            {config.allowPreviewGlobalHotkeys ? ui("关闭全局热键") : ui("启用全局热键")}
          </button>
        </div>
      )}

      {config.hotkeyError && (
        <div className="d04-banner err" role="alert" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <span>{config.hotkeyError}</span>
          <button
            type="button"
            className="d04-btn-ghost"
            style={{ flexShrink: 0 }}
            onClick={async () => {
              const res = await invoke<{ ok?: boolean; config?: SnapConfigDto }>('snapRun', { action: 'retryHotkeys' })
              if (res?.config) setConfig(res.config)
              else void loadConfig()
              if (!res?.config?.hotkeyError) setFeedback({ kind: 'ok', text: ui("全局快捷键已重新注册生效") })
            }}
          >
            <RotateCcw size={12} />{ui("重试注册")}
          </button>
        </div>
      )}

      {feedback && !feedback.forId && (
        <div className={`d04-banner ${feedback.kind === 'err' ? 'err' : 'ok'}`} role="status">
          {feedback.text}
        </div>
      )}

      {/* 1. Core 3 Shortcuts — Clean, immediate click-to-record */}
      <section className="d04-card">
        <div className="d04-card-head">
          <div>
            <h4>{ui("常用快捷键")}</h4>
            <p>{ui("直接点击右侧按键胶囊即可录入，修改后立即生效")}</p>
          </div>
          <button
            type="button"
            className="d04-link-btn"
            onClick={() => void savePatch({ resetAllKeys: true }, ui("已恢复全部默认快捷键"))}
          >
            <RotateCcw size={12} />{ui("恢复默认")}
          </button>
        </div>
        <div className="d04-key-list">
          {primaryItems.map(item => renderKeyRow(item, true))}
        </div>

        {/* Collapsible: More Shortcuts */}
        <div className="d04-fold-wrap">
          <button
            type="button"
            className="d04-fold-trigger"
            onClick={() => setMoreKeysOpen(v => !v)}
          >
            {moreKeysOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            <span>{ui("更多快捷键与标注键位")}</span>
            <small>{secondaryGlobal.length + secondaryLocal.length} {ui("项可选")}</small>
          </button>
          {moreKeysOpen && (
            <div className="d04-fold-body">
              <div className="d04-sub-heading">{ui("扩展全局动作（按需绑定）")}</div>
              <div className="d04-key-list compact">
                {secondaryGlobal.map(item => renderKeyRow(item, false))}
              </div>
              <div className="d04-sub-heading">{ui("截图内与贴图快捷操作")}</div>
              <div className="d04-key-list compact">
                {secondaryLocal.map(item => renderKeyRow(item, false))}
              </div>
            </div>
          )}
        </div>
      </section>

      {/* 2. General, Storage & Privacy */}
      <section className="d04-card">
        <div className="d04-card-head">
          <div>
            <h4><Shield size={14} />{ui("存储、后台与隐私")}</h4>
            <p>{ui("控制默认导出目录、系统托盘常驻与本机历史保留策略")}</p>
          </div>
        </div>

        <div className="d04-row">
          <div className="d04-row-copy">
            <strong>{ui("默认保存目录")}</strong>
            <span className="d04-mono-path" title={config.folder}>{config.folder}</span>
          </div>
          <button
            type="button"
            className="d04-btn-ghost"
            onClick={async () => {
              const picked = await invoke<string | null>('snapPickFolder')
              if (picked) void savePatch({ folder: picked }, ui("默认保存目录已更新"))
            }}
          >
            <FolderOpen size={13} />{ui("更改目录")}
          </button>
        </div>

        <label className="d04-row switch-row">
          <div className="d04-row-copy">
            <strong>{ui("后台保持托盘就绪")}</strong>
            <span>{ui("独立启动截图助手时，关闭面板后仍可使用快捷键。主窗口关闭方式请在音乐与托盘中设置。")}</span>
          </div>
          <input
            type="checkbox"
            className="d04-switch"
            checked={config.resident}
            onChange={e => void savePatch({ resident: e.target.checked })}
          />
        </label>

        <label className="d04-row switch-row">
          <div className="d04-row-copy">
            <strong>{ui("静默保存完成提示")}</strong>
            <span>{ui("使用静默截图保存时显示轻盈确认反馈，默认关闭以减少打扰")}</span>
          </div>
          <input
            type="checkbox"
            className="d04-switch"
            checked={config.notifications}
            onChange={e => void savePatch({ notifications: e.target.checked })}
          />
        </label>

        <label className="d04-row switch-row">
          <div className="d04-row-copy">
            <strong>{ui("保留本机截图历史")}</strong>
            <span>{ui("默认关闭；开启后在本地独立缓存近期截图，方便快速回溯贴图")}</span>
          </div>
          <input
            type="checkbox"
            className="d04-switch"
            checked={config.history}
            onChange={e => void savePatch({ history: e.target.checked })}
          />
        </label>

        {config.history && (
          <div className="d04-history-bar">
            <label>
              <span>{ui("最多保留")}</span>
              <input
                type="number"
                min={1}
                max={200}
                value={config.limit}
                onChange={e => void savePatch({ limit: Number(e.target.value) || 20 })}
              />
              <span>{ui("张")}</span>
            </label>
            <label>
              <span>{ui("最长天数")}</span>
              <input
                type="number"
                min={1}
                max={365}
                value={config.days}
                onChange={e => void savePatch({ days: Number(e.target.value) || 7 })}
              />
              <span>{ui("天")}</span>
            </label>
            <button
              type="button"
              className="d04-btn-ghost danger"
              onClick={() => void invoke('snapRun', { action: 'clearHistory' })}
            >
              <Trash2 size={13} />{ui("清理历史")}
            </button>
          </div>
        )}
      </section>

      {/* 3. Collapsible Advanced & Capture Diagnostics (hidden from casual users) */}
      <section className="d04-card subtle">
        <button
          type="button"
          className="d04-fold-trigger flat"
          onClick={() => setAdvancedOpen(v => !v)}
        >
          {advancedOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          <Sliders size={13} />
          <span>{ui("高级设置与捕获诊断")}</span>
          <small>{ui("仅在特殊显卡或全屏游戏环境下需要调整")}</small>
        </button>

        {advancedOpen && (
          <div className="d04-fold-body">
            <div className="d04-row">
              <div className="d04-row-copy">
                <strong>{ui("优先捕获引擎")}</strong>
                <span>{ui("默认自动选择最快通道，异常时自动安全回退")}</span>
              </div>
              <select
                className="d04-select"
                value={config.method}
                onChange={e => void savePatch({ method: Number(e.target.value) }, ui("捕获引擎偏好已保存"))}
              >
                {ENGINE_OPTIONS.map(opt => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </select>
            </div>
            <div className="d04-diag-box">
              <span className="d04-diag-label">{ui("最近一次捕获诊断（仅当前会话）")}</span>
              <code>{config.lastDiag}</code>
            </div>
          </div>
        )}
      </section>
    </div>
  )
}
