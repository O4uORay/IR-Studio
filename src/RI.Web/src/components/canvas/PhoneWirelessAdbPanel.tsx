import { tr as ui, useInterfaceLanguage as useUiLocale } from '../../utils/uiLanguage.ts'
import { useCallback, useEffect, useId, useState } from 'react'
import { ChevronDown, Link2, RefreshCw, SlidersHorizontal, Wifi, X } from 'lucide-react'
import { invoke } from '../../bridge'

export type WirelessDevice = { endpoint: string; name: string }
export type WirelessAdbDevice = { id: string; name: string; state: string }
type LegacyDevice = { id: string; name: string }
export type WirelessConnection = { device: WirelessAdbDevice; remembered: WirelessDevice; legacyDevices: LegacyDevice[] }

export function PhoneWirelessAdbPanel({ recent, locked, expanded, selectedDeviceId, run, onToggle, onConnected, onScan }: {
  recent?: WirelessDevice | null
  locked: boolean
  expanded: boolean
  selectedDeviceId: string
  run: (action: () => Promise<void>) => Promise<void>
  onConnected: (result: WirelessConnection) => void
  onToggle: () => void
  onScan: (device: WirelessAdbDevice) => Promise<void>
}) {
  useUiLocale()

  const configId = useId()
  const [pairEndpoint, setPairEndpoint] = useState('')
  const [code, setCode] = useState('')
  const [endpoint, setEndpoint] = useState('')
  const [operating, setOperating] = useState(false)
  const [message, setMessage] = useState('')
  const [connection, setConnection] = useState<WirelessConnection>()
  const [legacyId, setLegacyId] = useState('')
  const activeConnection = connection?.device.id === selectedDeviceId ? connection : undefined

  const updateConnection = useCallback((result: WirelessConnection) => {
    setConnection(result)
    setLegacyId('')
    onConnected(result)
  }, [onConnected])

  const operate = useCallback(async (action: () => Promise<void>) => {
    setOperating(true)
    setMessage('')
    try { await run(action) }
    finally { setOperating(false) }
  }, [run])

  useEffect(() => {
    let active = true
    const timer = window.setTimeout(() => void operate(async () => {
      const result = await invoke<WirelessConnection | null>('phoneWirelessDiscover')
      if (active && result) updateConnection(result)
    }), 0)
    return () => { active = false; window.clearTimeout(timer) }
  }, [operate, updateConnection])

  const connect = (reconnect: boolean) => operate(async () => {
    const result = await invoke<WirelessConnection>('phoneWirelessConnect',
      reconnect ? { reconnect: true } : { endpoint: endpoint.trim() })
    updateConnection(result)
    if (reconnect) await onScan(result.device)
  })

  const statusTone = operating ? 'busy' : activeConnection ? 'ready' : recent ? 'remembered' : 'idle'

  return (
    <section className={`cs-phone-wireless ${expanded ? 'is-expanded' : ''}`} aria-label={ui("无线 ADB")}>
      <div className="cs-phone-wireless-bar">
        <div className="cs-phone-wireless-summary">
          <span className={`cs-phone-pulse-dot tone-${statusTone}`} aria-hidden="true" />
          <Wifi size={14} className="cs-phone-wireless-icon" aria-hidden="true" />
          {activeConnection ? (
            <span className="cs-phone-wireless-text" role="status">
              {ui("已连接")} {activeConnection.device.name} · {activeConnection.remembered.endpoint}
            </span>
          ) : recent ? (
            <span className="cs-phone-wireless-text">
              {ui("上次连接")} {recent.name} · {recent.endpoint}
            </span>
          ) : (
            <span className="cs-phone-wireless-text">{ui("无线连接（同一局域网免数据线同步）")}</span>
          )}
        </div>
        <div className="cs-phone-wireless-actions">
          {recent && (
            <button
              type="button"
              className="cs-primary-btn cs-phone-btn-sm"
              disabled={locked}
              onClick={() => void connect(true)}
            >
              <RefreshCw size={12} aria-hidden="true" />
              {ui("重连并扫描增量")}
            </button>
          )}
          <button
            type="button"
            className="cs-ghost-btn cs-phone-btn-sm cs-phone-toggle-btn"
            disabled={locked}
            aria-expanded={expanded}
            aria-controls={configId}
            onClick={onToggle}
          >
            <SlidersHorizontal size={12} aria-hidden="true" />
            <span>{expanded ? ui("收起无线配置") : ui("展开无线配置")}</span>
            <ChevronDown size={13} className={`cs-phone-chevron ${expanded ? 'open' : ''}`} aria-hidden="true" />
          </button>
        </div>
      </div>

      <div id={configId} hidden={!expanded} className="cs-phone-wireless-config">
        {expanded && (
          <div className="cs-phone-wireless-body">
            <p className="cs-phone-wireless-hint">
              {ui("让手机与电脑处于同一局域网，在 Android 11+ 开发者选项中打开「无线调试」即可配对或直连。")}
            </p>
            <div className="cs-phone-wireless-grid">
              <div className="cs-phone-wireless-card">
                <div className="cs-phone-wireless-card-head">
                  <span className="cs-phone-step-num cs-num">01</span>
                  <strong>{ui("首次配对（仅需一次）")}</strong>
                </div>
                <div className="cs-phone-wireless-fields">
                  <label className="cs-phone-field">
                    <span>{ui("配对地址")}</span>
                    <input
                      value={pairEndpoint}
                      disabled={locked}
                      placeholder={ui("IP:配对端口")}
                      onChange={event => setPairEndpoint(event.target.value)}
                    />
                  </label>
                  <label className="cs-phone-field cs-phone-field-code">
                    <span>{ui("6 位配对码")}</span>
                    <input
                      type="password"
                      inputMode="numeric"
                      autoComplete="off"
                      maxLength={6}
                      value={code}
                      disabled={locked}
                      placeholder="••••••"
                      onChange={event => setCode(event.target.value)}
                    />
                  </label>
                  <button
                    type="button"
                    className="cs-ghost-btn cs-phone-btn-sm cs-phone-field-action"
                    disabled={locked || !pairEndpoint.trim() || !/^\d{6}$/.test(code)}
                    onClick={() => void operate(async () => {
                      const pairingCode = code
                      setCode('')
                      await invoke('phoneWirelessPair', { endpoint: pairEndpoint.trim(), code: pairingCode })
                      setMessage(ui("已配对。请返回手机的无线调试主页，输入主页上的连接地址。"))
                    })}
                  >
                    {ui("首次配对")}
                  </button>
                </div>
              </div>

              <div className="cs-phone-wireless-card">
                <div className="cs-phone-wireless-card-head">
                  <span className="cs-phone-step-num cs-num">02</span>
                  <strong>{ui("输入主页连接地址")}</strong>
                </div>
                <div className="cs-phone-wireless-fields">
                  <label className="cs-phone-field">
                    <span>{ui("连接地址")}</span>
                    <input
                      value={endpoint}
                      disabled={locked}
                      placeholder={ui("IP:连接端口")}
                      onChange={event => setEndpoint(event.target.value)}
                    />
                  </label>
                  <button
                    type="button"
                    className="cs-primary-btn cs-phone-btn-sm cs-phone-field-action"
                    disabled={locked || !endpoint.trim()}
                    onClick={() => void connect(false)}
                  >
                    {ui("连接")}
                  </button>
                </div>
              </div>
            </div>

            {Boolean(activeConnection?.legacyDevices.length) && activeConnection && (
              <div className="cs-phone-wireless-legacy">
                <Link2 size={14} aria-hidden="true" />
                <label className="cs-phone-field">
                  <span>{ui("关联同一台手机的旧导入记录（免重复导入）")}</span>
                  <select value={legacyId} disabled={locked} onChange={event => setLegacyId(event.target.value)}>
                    <option value="">{ui("选择旧设备")}</option>
                    {activeConnection.legacyDevices.map(item => (
                      <option key={item.id} value={item.id}>{item.name} · {item.id}</option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  className="cs-ghost-btn cs-phone-btn-sm"
                  disabled={locked || !legacyId}
                  onClick={() => void operate(async () => {
                    await invoke('phoneWirelessLink', { deviceId: activeConnection.device.id, legacyId })
                    updateConnection({
                      ...activeConnection,
                      legacyDevices: activeConnection.legacyDevices.filter(item => item.id !== legacyId)
                    })
                    setMessage(ui("已关联旧导入记录，将重新扫描增量。"))
                    await onScan(activeConnection.device)
                  })}
                >
                  {ui("确认是同一台手机")}
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {operating && (
        <div className="cs-phone-wireless-busy">
          <span className="cs-phone-spinner" aria-hidden="true" />
          <span role="status">{ui("正在等待无线 ADB 响应…")}</span>
          <button
            type="button"
            className="cs-ghost-btn cs-phone-btn-sm"
            onClick={() => void invoke('phoneWirelessCancel').catch(() => {})}
          >
            <X size={12} aria-hidden="true" />
            {ui("取消无线操作")}
          </button>
        </div>
      )}

      {message && expanded && (
        <p className="cs-phone-inline-notice" role="status">{message}</p>
      )}
    </section>
  )
}
