import { tr as ui, useInterfaceLanguage as useUiLocale } from '../../utils/uiLanguage.ts'
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import {
  AlertCircle,
  Cable,
  Check,
  CheckCircle2,
  ChevronDown,
  Download,
  FolderOpen,
  HelpCircle,
  Images,
  RefreshCw,
  ScanSearch,
  Smartphone,
  Terminal,
  Wifi,
  X
} from 'lucide-react'
import { invoke } from '../../bridge'
import {
  computeImportProgress,
  createAlbumPreviewLoader,
  formatCompactBytes,
  type AlbumPreviewState
} from '../../utils/phoneImportPreview'
import { PhoneWirelessAdbPanel, type WirelessConnection, type WirelessDevice } from './PhoneWirelessAdbPanel'
import { AnchoredModal } from './AnchoredModal'
import { IrSyncPanel } from './IrSyncPanel'
import './phone-import.css'

type Mode = 'mtp' | 'adb' | 'sync'
type Device = { id: string; name: string; state: string }
type Settings = { destination: string; adbPath: string; lastWireless?: WirelessDevice | null }
type Album = { path: string; name: string; total: number; newCount: number; bytes: number }
type Job = {
  phase: 'scanning' | 'scanned' | 'importing' | 'cancelling' | 'complete' | 'cancelled' | 'error'
  album: string
  completed: number
  total: number
  imported: number
  skipped: number
  failed: number
  message: string
  albums?: Album[]
  errors: string[]
  importedBytes?: number
  totalBytes?: number
}

const active = (job?: Job) => job?.phase === 'scanning' || job?.phase === 'importing' || job?.phase === 'cancelling'
const errorText = (error: unknown) => error instanceof Error ? error.message : ui("操作暂时无法完成。")
const formatBytes = (bytes: number) => bytes >= 1024 ** 3
  ? (bytes / 1024 ** 3).toFixed(2) + ' GB'
  : (bytes / 1024 ** 2).toFixed(2) + ' MB'

function deviceHelp(device?: Device) {
  const wireless = device?.id.includes(':') || device?.id.includes('._adb-tls-connect._tcp')
  if (wireless && device?.state === 'unauthorized') return ui("请在手机的无线调试界面重新配对此电脑。")
  if (wireless && device?.state !== 'ready') return ui("请检查局域网连接，再核对手机无线调试页面的连接端口。")
  if (device?.state === 'unauthorized') return ui("请解锁手机，在“允许 USB 调试”提示中选择允许，然后刷新设备。")
  if (device && device.state !== 'ready') return ui("手机连接尚未就绪。请解锁、重新插线并刷新设备。")
  return ''
}

// Keep the guide mounted for every transport. Toggling it must not remount
// IrSyncPanel, which owns the receiver session and the selected QR code.
export function PhoneConnectionGuide({ mode, open }: { mode: Mode; open: boolean }) {
  const guide = mode === 'sync' ? {
    title: ui("IR Sync 无线连接"),
    steps: [
      ui("将安卓手机和电脑连到同一个可信的局域网。"),
      ui("还没安装？点「下载手机端 App」，用手机相机或浏览器扫码安装。"),
      ui("回到「连接二维码」，用手机上的 IR Sync 扫码，选择相册并开始同步。")
    ]
  } : mode === 'adb' ? {
    title: ui("无线调试（Android 11+ 免线高速）"),
    steps: [
      ui("手机与电脑连入同一局域网，在「开发者选项」开启「无线调试」。"),
      ui("点「展开无线配置」。在手机上选择使用配对码配对，在电脑上输入配对地址和六位配对码。"),
      ui("返回手机的无线调试主页，输入主页上的连接地址。连接端口可能与配对端口不同。")
    ]
  } : {
    title: ui("有线导入（MTP / USB 文件传输）"),
    steps: [
      ui("使用数据线连接电脑并解锁手机屏幕。"),
      ui("下拉手机通知栏，点击 USB 提示切换为「文件传输 / MTP」。"),
      ui("点击下方「刷新设备」，就绪后「扫描相册」挑选增量导入。")
    ]
  }
  const Icon = mode === 'mtp' ? Cable : Wifi
  return (
    <div id="cs-phone-guide-accordion" className={open ? 'cs-phone-guide-collapse open' : 'cs-phone-guide-collapse'}
      aria-hidden={!open}>
      <div className="cs-phone-guide-inner">
        <article className="cs-phone-guide-card">
          <header>
            <span className="cs-phone-guide-icon" aria-hidden="true"><Icon size={14} /></span>
            <strong>{guide.title}</strong>
          </header>
          <ol>
            {guide.steps.map((step, index) => (
              <li key={index}><span aria-hidden="true">{index + 1}</span>{step}</li>
            ))}
          </ol>
        </article>
      </div>
    </div>
  )
}

export function PhoneImportDialog({ onClose, onImported }: { onClose: () => void; onImported: () => Promise<unknown> }) {
  useUiLocale()

  const [dialogVisible, setDialogVisible] = useState(true)
  const [mode, setMode] = useState<Mode>('mtp')
  const [settings, setSettings] = useState<Settings>()
  const [devices, setDevices] = useState<Device[]>([])
  const [deviceId, setDeviceId] = useState('')
  const [downloads, setDownloads] = useState(false)
  const [job, setJob] = useState<Job>()
  const [selection, setSelection] = useState<Set<string>>(new Set())
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [wirelessExpanded, setWirelessExpanded] = useState(false)
  const [guideOpen, setGuideOpen] = useState(false)
  const [scanGeneration, setScanGeneration] = useState(0)
  const [importStartedAt, setImportStartedAt] = useState<number | null>(null)
  const [nowTick, setNowTick] = useState(() => Date.now())

  const progressGeneration = useRef(0)
  const scrollBodyRef = useRef<HTMLDivElement>(null)
  const closeTimerRef = useRef<number | null>(null)
  const busy = active(job)

  const requestClose = useCallback(() => {
    if (pending || busy) return
    void invoke('phonePreviewCancel').catch(() => {})
    setDialogVisible(false)
    if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current)
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null
      onClose()
    }, 210)
  }, [busy, onClose, pending])

  useEffect(() => () => {
    if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current)
    void invoke('phonePreviewCancel').catch(() => {})
  }, [])

  const finishScan = useCallback((albums: Album[]) => {
    setWirelessExpanded(false)
    setSelection(selectImportableAlbums(albums))
    setScanGeneration(gen => gen + 1)
  }, [])

  const device = devices.find(item => item.id === deviceId)

  useEffect(() => {
    let disposed = false
    void invoke<Settings>('phoneSettings').then(result => {
      if (!disposed) setSettings(result)
    }).catch(reason => {
      if (!disposed) setError(errorText(reason))
    })
    return () => { disposed = true }
  }, [])

  useEffect(() => {
    if (job?.phase === 'importing' && importStartedAt === null) {
      setImportStartedAt(Date.now())
    } else if (job?.phase !== 'importing' && job?.phase !== 'cancelling' && importStartedAt !== null) {
      setImportStartedAt(null)
    }
  }, [job?.phase, importStartedAt])

  useEffect(() => {
    if (!busy) return
    let disposed = false
    let timer = 0
    const generation = progressGeneration.current
    async function poll() {
      try {
        const next = await invoke<Job>('phoneProgress')
        if (disposed || generation !== progressGeneration.current) return
        setJob(next)
        setNowTick(Date.now())
        if (active(next)) timer = window.setTimeout(() => void poll(), 220)
        else if (next.phase === 'scanned') finishScan(next.albums ?? [])
        else if (next.imported > 0) await onImported()
      } catch (reason) {
        if (disposed || generation !== progressGeneration.current) return
        setError(errorText(reason))
        timer = window.setTimeout(() => void poll(), 800)
      }
    }
    timer = window.setTimeout(() => void poll(), 180)
    return () => { disposed = true; window.clearTimeout(timer) }
  }, [busy, finishScan, onImported])

  const run = useCallback(async (action: () => Promise<void>) => {
    setPending(true)
    setError('')
    try { await action() }
    catch (reason) { setError(errorText(reason)) }
    finally { setPending(false) }
  }, [])

  const acceptWireless = useCallback(({ device: next, remembered }: WirelessConnection) => {
    void invoke('phonePreviewCancel').catch(() => {})
    setDevices(current => [next, ...current.filter(item => item.id !== next.id)])
    setDeviceId(next.id)
    setSettings(previous => previous ? { ...previous, lastWireless: remembered } : previous)
    setWirelessExpanded(false)
    setJob(undefined)
  }, [])

  const switchMode = (nextMode: Mode) => {
    if (locked || nextMode === mode) return
    void invoke('phonePreviewCancel').catch(() => {})
    if (scrollBodyRef.current) scrollBodyRef.current.scrollTop = 0
    setMode(nextMode)
    setDevices([])
    setDeviceId('')
    setJob(undefined)
    setError('')
    setWirelessExpanded(false)
  }

  async function chooseAdb() {
    await run(async () => {
      const next = await invoke<Settings | null>('phoneChooseAdb')
      if (next) { setSettings(next); setDevices([]); setDeviceId(''); setJob(undefined) }
    })
  }

  async function scanDevice(target: Device) {
    void invoke('phonePreviewCancel').catch(() => {})
    setSelection(new Set())
    const next = await invoke<Job>('phoneScan', { mode, deviceId: target.id, deviceName: target.name, downloads })
    if (next.phase === 'scanned') finishScan(next.albums ?? [])
    setJob(next)
  }

  async function refresh() {
    void invoke('phonePreviewCancel').catch(() => {})
    setJob(undefined)
    await run(async () => {
      setDevices([])
      setDeviceId('')
      const result = await invoke<Device[]>('phoneDevices', { mode })
      setDevices(result)
      setDeviceId((result.find(item => item.state === 'ready') ?? result[0])?.id ?? '')
      if (!result.length) setError(mode === 'mtp'
        ? ui("未检测到设备。请解锁手机，连接数据线，并将 USB 用途切换到“文件传输（MTP）”。")
        : ui("未检测到设备。请开启 USB 调试、连接数据线并在手机上允许授权，或使用上方无线调试连接。"))
    })
  }

  const fetchAlbumPreviews = useCallback(async (albumPath: string) => {
    try {
      const result = await invoke<string[]>('phoneAlbumPreview', { albumPath, limit: 3 })
      return Array.isArray(result) ? result : []
    } catch {
      return []
    }
  }, [])

  const albums = job?.albums ?? []
  const selectedAlbums = albums.filter(album => album.newCount > 0 && selection.has(album.path))
  const selectedCount = selectedAlbums.reduce((sum, album) => sum + album.newCount, 0)
  const selectedBytes = selectedAlbums.reduce((sum, album) => sum + album.bytes, 0)
  const locked = pending || busy

  const deviceStatusTone = busy
    ? 'busy'
    : device?.state === 'ready'
      ? 'ready'
      : device
        ? 'warn'
        : 'idle'

  const deviceStatusLabel = busy
    ? (job?.phase === 'scanning' ? ui("扫描增量中") : job?.phase === 'cancelling' ? ui("正在安全取消") : ui("高速导入中"))
    : device?.state === 'ready'
      ? ui("已就绪 · {}", device.name)
      : device
        ? ui("{} · 等待授权", device.name)
        : mode === 'adb'
          ? ui("等待有线或无线 ADB")
          : ui("等待 USB / MTP 连接")

  const progressMetrics = useMemo(() => {
    if (!job || job.phase !== 'importing') return null
    return computeImportProgress({
      completed: job.completed,
      total: job.total,
      importedBytes: job.importedBytes ?? 0,
      totalBytes: job.totalBytes || selectedBytes,
      elapsedMs: importStartedAt ? Math.max(0, nowTick - importStartedAt) : 0
    })
  }, [job, selectedBytes, importStartedAt, nowTick])

  const helpBanner = deviceHelp(device)

  return (
    <AnchoredModal
      open={dialogVisible}
      sizeClass="wide"
      modalClassName="cs-phone-modal-shell"
      onClose={requestClose}
    >
      {/* Minimalist Frosted Header */}
      <div className="cs-modal-head cs-phone-modal-head">
        <div className="cs-phone-head-title">
          <span className="cs-phone-head-emblem" aria-hidden="true">
            <Smartphone size={16} strokeWidth={1.9} />
          </span>
          <div className="cs-phone-head-text">
            <span className="cs-phone-head-name">{ui("导入手机相册")}</span>
            <span className="cs-phone-head-status">
              <span className={`cs-phone-pulse-dot tone-${deviceStatusTone}`} aria-hidden="true" />
              <span title={mode === 'sync' ? undefined : deviceStatusLabel}>{mode === 'sync' ? ui("局域网直接接收") : deviceStatusLabel}</span>
            </span>
          </div>
        </div>

        <div className="cs-phone-head-actions">
          {/* Segmented Mode Pill */}
          <div className="cs-phone-mode-switch" role="tablist" aria-label={ui("连接模式")}>
            <span className={`cs-phone-mode-slider ${mode === 'adb' ? 'is-adb' : mode === 'sync' ? 'is-sync' : 'is-mtp'}`} aria-hidden="true" />
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'mtp'}
              className={`cs-phone-mode-btn ${mode === 'mtp' ? 'active' : ''}`}
              disabled={locked}
              onClick={() => switchMode('mtp')}
            >
              <Cable size={13} aria-hidden="true" />
              <span>{ui("MTP 有线")}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'adb'}
              className={`cs-phone-mode-btn ${mode === 'adb' ? 'active' : ''}`}
              disabled={locked}
              onClick={() => switchMode('adb')}
            >
              <Wifi size={13} aria-hidden="true" />
              <span>{ui("ADB 无线/高速")}</span>
            </button>
            <button type="button" role="tab" aria-selected={mode === 'sync'}
              className={`cs-phone-mode-btn ${mode === 'sync' ? 'active' : ''}`} disabled={locked}
              onClick={() => switchMode('sync')}>
              <Wifi size={13} aria-hidden="true" /><span>{ui("IR Sync（极速无线）")}</span>
            </button>
          </div>

          <button
            type="button"
            className={`cs-phone-guide-btn ${guideOpen ? 'active' : ''}`}
            aria-expanded={guideOpen}
            aria-controls="cs-phone-guide-accordion"
            onClick={() => {
              if (!guideOpen && scrollBodyRef.current) scrollBodyRef.current.scrollTop = 0
              setGuideOpen(open => !open)
            }}
          >
            <HelpCircle size={14} aria-hidden="true" />
            <span>{ui("连接指南")}</span>
            <ChevronDown size={13} className={`cs-phone-chevron ${guideOpen ? 'open' : ''}`} aria-hidden="true" />
          </button>

          <button
            type="button"
            className="cs-icon-btn"
            aria-label={ui("关闭")}
            disabled={locked}
            onClick={requestClose}
          >
            <X size={16} />
          </button>
        </div>
      </div>

      {/* Main Scrollable Content */}
      <div className="cs-phone-import" ref={scrollBodyRef}>
        <PhoneConnectionGuide mode={mode} open={guideOpen} />
        {mode === 'sync' ? (dialogVisible && <IrSyncPanel onImported={onImported} onView={requestClose} />) : <>
        {/* Compact Control Bar: Device Selector + Scan + Options */}
        <section className="cs-phone-control-strip" aria-label={ui("设备与扫描控制")}>
          <div className="cs-phone-control-left">
            <button
              type="button"
              className="cs-ghost-btn cs-phone-btn-sm"
              disabled={locked}
              onClick={() => void refresh()}
            >
              <RefreshCw size={13} className={pending ? 'cs-spin' : ''} aria-hidden="true" />
              <span>{ui("刷新设备")}</span>
            </button>

            {devices.length > 0 ? (
              <select
                className="cs-phone-device-select"
                aria-label={ui("选择手机")}
                value={deviceId}
                disabled={locked}
                onChange={event => {
                  void invoke('phonePreviewCancel').catch(() => {})
                  setDeviceId(event.target.value)
                  setJob(undefined)
                }}
              >
                {devices.map(item => (
                  <option key={item.id} value={item.id}>
                    {item.name}{item.state === 'unauthorized' ? ui("（未授权）") : ''}
                  </option>
                ))}
              </select>
            ) : (
              <span className="cs-phone-empty-device-hint">
                {mode === 'mtp' ? ui("连接数据线后点刷新检测手机") : ui("可刷有线设备，或在下方一键无线重连")}
              </span>
            )}
          </div>

          <div className="cs-phone-control-right">
            <label className="cs-phone-switch-chip">
              <input
                type="checkbox"
                checked={downloads}
                disabled={locked}
                onChange={event => {
                  setDownloads(event.target.checked)
                  setJob(undefined)
                }}
              />
              <span>{ui("包含 Download")}</span>
            </label>

            <button
              type="button"
              className="cs-primary-btn cs-phone-btn-sm"
              disabled={locked || device?.state !== 'ready'}
              onClick={() => void run(async () => {
                if (!device) return
                await scanDevice(device)
              })}
            >
              <ScanSearch size={13} aria-hidden="true" />
              <span>{ui("扫描相册")}</span>
            </button>
          </div>
        </section>

        {/* Wireless ADB Strip (collapsed to sleek glass bar by default) */}
        {mode === 'adb' && (
          <PhoneWirelessAdbPanel
            recent={settings?.lastWireless}
            locked={locked}
            expanded={wirelessExpanded}
            selectedDeviceId={deviceId}
            run={run}
            onToggle={() => setWirelessExpanded(open => !open)}
            onConnected={acceptWireless}
            onScan={scanDevice}
          />
        )}

        {/* Subtle Utility Meta Strip (Destination + Optional ADB override) */}
        <div className="cs-phone-meta-strip">
          <div className="cs-phone-meta-item" title={settings?.destination}>
            <FolderOpen size={13} aria-hidden="true" />
            <span className="cs-phone-meta-label">{ui("保存至")}</span>
            <span className="cs-phone-path">{settings?.destination || ui("正在读取导入位置…")}</span>
            <button
              type="button"
              className="cs-phone-link-btn"
              disabled={locked}
              onClick={() => void run(async () => {
                const next = await invoke<Settings | null>('phoneChooseDestination')
                if (next) setSettings(next)
              })}
            >
              {ui("更改位置")}
            </button>
          </div>

          {mode === 'adb' && (
            <div className="cs-phone-meta-item" title={settings?.adbPath || ui("本机 ADB（自动检测）")}>
              <Terminal size={13} aria-hidden="true" />
              <span className="cs-phone-path">{settings?.adbPath || ui("本机 ADB（自动检测）")}</span>
              <button
                type="button"
                className="cs-phone-link-btn"
                disabled={locked}
                onClick={() => void chooseAdb()}
              >
                {ui("指定 adb.exe")}
              </button>
              {settings?.adbPath && (
                <button
                  type="button"
                  className="cs-phone-link-btn"
                  disabled={locked}
                  onClick={() => void run(async () => {
                    setSettings(await invoke<Settings>('phoneResetAdb'))
                    setDevices([])
                    setDeviceId('')
                    setJob(undefined)
                  })}
                >
                  {ui("自动检测 ADB")}
                </button>
              )}
            </div>
          )}
        </div>

        {/* Device Authorization / Connection Help Notice */}
        {helpBanner && (
          <p className="cs-phone-inline-notice tone-warn" role="status">
            <AlertCircle size={14} aria-hidden="true" />
            <span>{helpBanner}</span>
          </p>
        )}

        {/* Active Scan / Import Smooth Progress Card */}
        {busy && job && (
          <section className="cs-phone-progress-card" aria-label={ui("任务进度")}>
            <div className="cs-phone-progress-head">
              <div className="cs-phone-progress-title">
                <span className="cs-phone-spinner" aria-hidden="true" />
                <span role="status">
                  {job.phase === 'scanning' ? ui("正在扫描相册") : job.phase === 'cancelling' ? ui("正在安全取消") : ui("正在增量导入")}
                  {job.album ? ` · ${job.album}` : ''}
                </span>
              </div>
              <div className="cs-phone-progress-stats cs-num">
                {job.phase === 'importing' && progressMetrics ? (
                  <>
                    <span className="cs-phone-speed-pill">{progressMetrics.speedLabel}</span>
                    <span>{job.completed} / {job.total}</span>
                    <strong>{progressMetrics.percent}%</strong>
                  </>
                ) : (
                  <span>{ui("已扫描")} {job.completed}{job.total ? ` / ${job.total}` : ''} {ui("项")}</span>
                )}
              </div>
            </div>

            <div className={`cs-phone-progress-track ${job.phase === 'scanning' ? 'is-indeterminate' : ''}`}>
              <div
                className="cs-phone-progress-fill"
                style={job.phase === 'importing' && progressMetrics
                  ? { width: `${Math.max(3, progressMetrics.percent)}%` }
                  : undefined}
              />
            </div>

            <div className="cs-phone-progress-foot">
              <span className="cs-phone-progress-sub cs-num">
                {job.phase === 'importing' && progressMetrics
                  ? ui("已传输 {} · 已保留已完成文件", progressMetrics.transferredLabel)
                  : ui("正在比对本地指纹以跳过已同步内容…")}
              </span>
              <button
                type="button"
                className="cs-ghost-btn cs-phone-btn-sm"
                disabled={job.phase === 'cancelling'}
                onClick={() => {
                  progressGeneration.current++
                  setJob(previous => previous && { ...previous, phase: 'cancelled', message: ui("已取消，已完成的文件会保留。") })
                  void invoke<Job>('phoneCancel').then(next => {
                    if (next.imported > 0) return onImported()
                  }).catch(reason => setError(errorText(reason)))
                }}
              >
                {ui("取消")}
              </button>
            </div>
          </section>
        )}

        {/* Completion / Status Banner */}
        {job?.message && !busy && (
          <p
            className={`cs-phone-inline-notice ${job.phase === 'complete' ? 'tone-success' : job.phase === 'error' ? 'tone-error' : ''}`}
            role="status"
          >
            {job.phase === 'complete'
              ? <CheckCircle2 size={14} aria-hidden="true" />
              : <AlertCircle size={14} aria-hidden="true" />}
            <span>
              {job.message}
              {job.phase !== 'scanned' && (job.imported || job.failed || job.skipped)
                ? ui(" 完成 {}，跳过 {}，失败 {}。", job.imported, job.skipped, job.failed)
                : ''}
            </span>
          </p>
        )}

        {Boolean(job?.errors.length) && (
          <details className="cs-phone-error-details">
            <summary>{ui("查看错误明细（")}{job?.errors.length} {ui("条，最多 100 条）")}</summary>
            <ul>{job?.errors.map((message, index) => <li key={index}>{message}</li>)}</ul>
          </details>
        )}

        {error && (
          <p className="cs-phone-inline-notice tone-error" role="alert">
            <AlertCircle size={14} aria-hidden="true" />
            <span>{error}</span>
          </p>
        )}

        {/* Album Card Grid with Lazy Multi-Photo Previews */}
        {albums.length > 0 ? (
          <PhoneAlbumChecklist
            albums={albums}
            selection={selection}
            disabled={locked}
            previewMode={mode}
            scanGeneration={scanGeneration}
            scrollRootRef={scrollBodyRef}
            fetchAlbumPreviews={fetchAlbumPreviews}
            onSelectAll={() => setSelection(selectImportableAlbums(albums))}
            onClear={() => setSelection(new Set())}
            onCheck={(album, checked) => setSelection(previous => updatePhoneAlbumSelection(previous, album, checked))}
          />
        ) : !busy && (
          <div className="cs-phone-stage-placeholder">
            <div className="cs-phone-stage-glyph" aria-hidden="true">
              <Images size={24} strokeWidth={1.6} />
            </div>
            <strong>
              {device?.state === 'ready'
                ? ui("设备已连接，点击「扫描相册」预览可导入内容")
                : mode === 'adb'
                  ? ui("一键重连无线设备，或插入数据线后刷新检测")
                  : ui("连接手机并开启「文件传输 (MTP)」后扫描相册")}
            </strong>
            <span>{ui("扫描阶段仅读取目录清单、毫秒级展示相册卡片；缩略图按视口按需异步加载。")}</span>
          </div>
        )}
        </>}
      </div>

      {/* Sticky Translucent Action Footer */}
      {albums.length > 0 && (
        <div className="cs-phone-import-footer">
          <div className="cs-phone-footer-summary" aria-live="polite">
            <strong className="cs-num">{ui("已选")} {selectedAlbums.length} {ui("个相册 ·")} {selectedCount} {ui("项待导入")}</strong>
            <span className="cs-phone-footer-bytes cs-num">{formatBytes(selectedBytes)}</span>
          </div>
          <button
            type="button"
            className="cs-primary-btn cs-phone-import-submit"
            disabled={locked || !selectedCount}
            onClick={() => void run(async () => {
              void invoke('phonePreviewCancel').catch(() => {})
              setImportStartedAt(Date.now())
              setJob(await invoke<Job>('phoneImport', { albums: selectedAlbums.map(album => album.path) }))
            })}
          >
            <Download size={14} aria-hidden="true" />
            <span>{ui("导入所选相册")}</span>
          </button>
        </div>
      )}
    </AnchoredModal>
  )
}

function selectImportableAlbums(albums: Album[]) {
  return new Set(albums.filter(album => album.newCount > 0).map(album => album.path))
}

export function updatePhoneAlbumSelection(selection: ReadonlySet<string>, album: Album, checked: boolean) {
  const next = new Set(selection)
  if (checked && album.newCount > 0) next.add(album.path)
  else next.delete(album.path)
  return next
}

export function PhoneAlbumChecklist({
  albums,
  selection,
  disabled,
  onSelectAll,
  onClear,
  onCheck,
  previewMode = 'adb',
  scanGeneration = 0,
  scrollRootRef,
  fetchAlbumPreviews
}: {
  albums: Album[]
  selection: ReadonlySet<string>
  disabled: boolean
  onSelectAll: () => void
  onClear: () => void
  onCheck: (album: Album, checked: boolean) => void
  previewMode?: Mode
  scanGeneration?: number
  scrollRootRef?: RefObject<HTMLDivElement | null>
  fetchAlbumPreviews?: (albumPath: string) => Promise<string[]>
}) {
  useUiLocale()

  const [previews, setPreviews] = useState<Record<string, AlbumPreviewState>>({})
  const loaderRef = useRef<ReturnType<typeof createAlbumPreviewLoader> | null>(null)
  const cardNodesRef = useRef<Map<string, HTMLElement>>(new Map())

  useEffect(() => {
    setPreviews({})
    loaderRef.current?.dispose()
    if (!fetchAlbumPreviews || disabled) {
      loaderRef.current = null
      return
    }
    const loader = createAlbumPreviewLoader(fetchAlbumPreviews, previewMode === 'mtp' ? 1 : 2)
    loaderRef.current = loader
    return () => {
      loader.dispose()
      if (loaderRef.current === loader) loaderRef.current = null
    }
  }, [fetchAlbumPreviews, previewMode, scanGeneration, disabled])

  useEffect(() => {
    const loader = loaderRef.current
    if (!loader || disabled || !albums.length) return

    let cancelled = false
    const triggerLoad = (albumPath: string) => {
      if (cancelled) return
      const cached = loader.get(albumPath)
      if (cached) {
        setPreviews(prev => prev[albumPath]?.status === cached.status ? prev : { ...prev, [albumPath]: cached })
        return
      }
      setPreviews(prev => {
        if (prev[albumPath]) return prev
        return { ...prev, [albumPath]: { status: 'loading', urls: [] } }
      })
      void loader.request(albumPath).then(result => {
        if (cancelled) return
        setPreviews(prev => ({ ...prev, [albumPath]: result }))
      })
    }

    if (typeof IntersectionObserver === 'undefined') {
      albums.slice(0, 6).forEach(album => triggerLoad(album.path))
      return () => { cancelled = true }
    }

    const observer = new IntersectionObserver(
      entries => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue
          const path = (entry.target as HTMLElement).dataset.albumPath
          if (path) {
            observer.unobserve(entry.target)
            triggerLoad(path)
          }
        }
      },
      {
        root: scrollRootRef?.current ?? null,
        rootMargin: '120px 0px',
        threshold: 0.01
      }
    )

    for (const album of albums) {
      const node = cardNodesRef.current.get(album.path)
      if (node) observer.observe(node)
    }

    return () => {
      cancelled = true
      observer.disconnect()
    }
  }, [albums, disabled, previewMode, scanGeneration, scrollRootRef])

  const importableCount = albums.filter(album => album.newCount > 0).length

  return (
    <section className="cs-phone-albums" aria-label={ui("待导入相册")}>
      <div className="cs-phone-albums-bar">
        <div className="cs-phone-albums-heading">
          <strong>{ui("发现")} {albums.length} {ui("个相册")}</strong>
          <span className="cs-num">{importableCount} {ui("个包含新增内容")}</span>
        </div>
        <div className="cs-phone-albums-actions">
          <button type="button" className="cs-ghost-btn cs-phone-btn-sm" disabled={disabled} onClick={onSelectAll}>{ui("全选")}</button>
          <button type="button" className="cs-ghost-btn cs-phone-btn-sm" disabled={disabled} onClick={onClear}>{ui("取消全选")}</button>
        </div>
      </div>

      <div className="cs-phone-album-grid">
        {albums.map(album => {
          const isSelected = selection.has(album.path)
          const isDisabled = disabled || !album.newCount
          const preview = previews[album.path]
          const urls = preview?.urls ?? []
          const isLoadingPreview = Boolean(fetchAlbumPreviews) && (!preview || preview.status === 'loading')

          return (
            <label
              key={album.path}
              ref={node => {
                if (node) cardNodesRef.current.set(album.path, node)
                else cardNodesRef.current.delete(album.path)
              }}
              data-album-path={album.path}
              className={`cs-phone-album-card ${isSelected ? 'is-selected' : ''} ${!album.newCount ? 'is-synced' : ''}`}
              title={album.path}
            ><input
                type="checkbox"
                checked={isSelected}
                disabled={isDisabled}
                onChange={event => onCheck(album, event.target.checked)}
              /><div className={`cs-phone-album-collage count-${urls.length}`}>
                {urls.length > 0 ? (
                  urls.map((src, idx) => (
                    <span className={`cs-phone-album-thumb slot-${idx}`} key={idx}>
                      <img src={src} alt="" loading="eager" decoding="async" draggable={false} />
                    </span>
                  ))
                ) : isLoadingPreview ? (
                  <div className="cs-phone-album-skeleton" aria-hidden="true">
                    <span className="cs-phone-skel-main" />
                    <span className="cs-phone-skel-side" />
                    <span className="cs-phone-skel-side" />
                  </div>
                ) : (
                  <div className="cs-phone-album-fallback" aria-hidden="true">
                    <Images size={22} strokeWidth={1.6} />
                  </div>
                )}

                <span className={`cs-phone-album-check-badge ${isSelected ? 'checked' : ''}`} aria-hidden="true">
                  {isSelected && <Check size={12} strokeWidth={2.8} />}
                </span>

                <span className={`cs-phone-album-new-pill cs-num ${album.newCount > 0 ? 'has-new' : ''}`}>
                  {album.newCount > 0 ? ui("+{} 待导入", album.newCount) : ui("已同步")}
                </span>
              </div>

              <div className="cs-phone-album-card-body">
                <span className="cs-phone-album-label">
                  <strong>{album.name}</strong>
                  <small>{album.path}</small>
                </span>
                <div className="cs-phone-album-stats cs-num">
                  <span>{ui("共")} {album.total} {ui("项")}</span>
                  <span className="cs-phone-album-size-pill">{formatCompactBytes(album.bytes)}</span>
                </div>
              </div>
            </label>
          )
        })}
      </div>
    </section>
  )
}
