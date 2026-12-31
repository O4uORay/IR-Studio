import { tr as ui, useInterfaceLanguage as useUiLocale } from '../../utils/uiLanguage.ts'
import { useEffect, useMemo, useRef, useState } from 'react'
import { batchState, type SyncBatch } from '../../utils/irSyncBatch'
import { CheckCircle2, AlertCircle } from 'lucide-react'
import { irSyncRefresh } from '../../utils/irSyncRefresh'
import { invoke } from '../../bridge'
import { formatCompactBytes, formatTransferRate } from '../../utils/phoneImportPreview'
import { irSyncDownloadUrl, irSyncQrPayload, irSyncQrSvg } from '../../utils/irSyncQr'

type Connection = { ip: string; port: number; token: string; downloadToken: string; pcName: string; directory: string }
type Status = { batch?: SyncBatch | null; connected: boolean; active: number; imported: number; receivedBytes: number; bytesPerSecond: number }

function SyncFeedback({status,ready,refreshed,view}:{
  status: Status; ready:boolean; refreshed:number; view:()=>void
}) {
  const en=useUiLocale()==='en'
  const batch=status.batch
  const state=batch && batchState(batch)
  const [ack,setAck]=useState('')
  const [legacy,setLegacy]=useState(0)
  const last=useRef(0)
  // Older clients never tell us the batch size or signal a final result.
  // Show a receipt for committed files, not a guessed success percentage.
  useEffect(()=>{
    if(batch){last.current=status.imported;return}
    if(!ready||status.active||status.imported<=last.current)return
    const timer=window.setTimeout(()=>setLegacy(status.imported),1300)
    return ()=>window.clearTimeout(timer)
  },[ready,status.active,status.imported,batch?.id])
  const id=batch?.id ?? 'legacy-'+legacy
  const show=ready && !status.active && id!==ack && (batch?!state?.pending:legacy>last.current && legacy===status.imported)
  const dialog=useRef<HTMLDialogElement>(null)
  useEffect(()=>{
    const node=dialog.current
    if(!show || !node)return
    node.showModal()
    return ()=>node.close()
  },[show,id])
  if(!ready)return null
  const rate = status.active && status.bytesPerSecond>0 ? formatTransferRate(status.bytesPerSecond) : ''
  if(state?.pending || status.active){
    const checking=batch?.phase==='checking'
    const progress=checking || !state ? undefined : state.percent
    const bytes=batch?.totalBytes ? formatCompactBytes(batch.receivedBytes)+' / '+formatCompactBytes(batch.totalBytes) : ''
    return <div className="sync-transfer">
      <div><strong>{checking?(en?'Checking existing files':ui('正在核对已有文件')):(en?'Receiving files':ui('正在接收文件'))}</strong>
      <b>{progress!==undefined?progress+'%':null}</b></div>
      <progress max={100} value={progress} aria-label={en?'Transfer progress':ui('传输进度')}/>
      <div><span>{batch && state ? (checking ? (en?'Selected ':ui('已选 '))+batch.total :
        (en?'Processed ':ui('已处理 '))+state.done+' / '+batch.total+(batch.skipped?' · '+(en?'Skipped ':ui('跳过 '))+batch.skipped:'')) : formatCompactBytes(status.receivedBytes)}</span>
        <span>{[bytes,rate].filter(Boolean).join(' · ')}</span></div>
    </div>
  }
  if(!show)return null
  const imported=batch?.imported??(legacy-last.current)
  const canceled=batch?.phase==='canceled'
  const interrupted=batch?.phase==='interrupted'
  const ok=!batch||state?.success
  const title=!batch ? (en?'Files received':ui('已收到文件')) :
    canceled ? (en?'Sync canceled':ui('同步已取消')) :
    interrupted ? (en?'Connection interrupted':ui('连接已中断')) :
    !ok ? (en?'Sync incomplete':ui('同步未完成')) :
    !imported ? (en?'Already up to date':ui('已是最新')) : (en?'Sync complete':ui('同步完成'))
  const dismiss=()=>{
    if(!batch)last.current=legacy
    setAck(id)
  }
  return <dialog ref={dialog} className="sync-receipt" data-sync-result={batch?.phase??'received'}
      aria-labelledby="sync-receipt-title" onCancel={e=>{e.preventDefault();dismiss()}}
      onKeyDown={e=>e.stopPropagation()} onPointerDown={e=>e.stopPropagation()}>
    <div className="sync-receipt-mark" data-success={!!ok}>
      {ok?<CheckCircle2 size={32}/>:<AlertCircle size={32}/>}
    </div>
    <h3 id="sync-receipt-title">{title}</h3>
    <div className="sync-receipt-stats">
      <div><b>{imported}</b>{en?'Imported':ui('已入库')}</div>
      {batch&&<div><b>{batch.skipped}</b>{en?'Skipped':ui('重复跳过')}</div>}
      {!!state?.missing&&<div><b>{state.missing}</b>{canceled||interrupted?(en?'Remaining':ui('未完成')):(en?'Failed':ui('失败'))}</div>}
    </div>
    <p>{!ok ? (en?'Saved files are safe. Select the same items to retry.':ui('已入库的文件会保留，可在手机上重新选择并同步。')):
      !imported ? (en?'All selected files are already in your library.':ui('选中的文件已在相册中，无需重复导入。')):
      refreshed<status.imported ? (en?'Updating albums…':ui('正在更新手机相册…')) :
      (en?'Ready for another transfer.':ui('相册已更新，可以继续同步。'))}</p>
    <div className="sync-receipt-actions">
      {imported>0&&<button type="button" className="cs-ghost-btn" onClick={()=>{dismiss();view()}}
        title={en?'Stop receiving and view albums':ui('停止接收并查看手机相册')}>{en?'View albums':ui('查看相册')}</button>}
      <button type="button" className="cs-primary-btn" autoFocus onClick={dismiss}>{en?'OK':ui('确定')}</button>
    </div>
  </dialog>
}

function MigrationNotice(){
  const en=useUiLocale()==='en'
  const [verified,verify]=useState(false)
  return <aside className="ir-sync-migration" aria-label={en?'IR Sync migration':ui('IR Sync 迁移')}>
    <strong>{en?'Moving from a test build? Keep the old app for now.':ui('从测试版迁移？请先保留旧应用。')}</strong>
    <p>{en?'Finish syncing. Open important files on the PC and keep a separate backup. Uninstalling may erase local settings and pairing data.':ui('先完成同步，在电脑上打开重要文件并另做备份。卸载可能清除本机设置和配对记录。')}</p>
    <label><input type="checkbox" checked={verified} onChange={e=>verify(e.currentTarget.checked)}/>
      {en?'I verified my backup and have the officially signed APK.':ui('我已核实重要数据安全，并已取得正式签名的安装包。')}</label>
    {verified&&<p role="status">{en?'Only if the signatures differ, uninstall the test app manually. Install the verified release, grant permissions again and pair with the PC. Try syncing one file first.':ui('仅在签名不同时，手动卸载旧测试版。安装核验过的正式版，重新授权并配对电脑。先同步一个文件检查结果。')}</p>}
  </aside>
}

export function IrSyncPanel({ onImported, onView }: { onImported: () => Promise<unknown>; onView: () => void }) {
  useUiLocale()

  const [enabled, setEnabled] = useState(true)
  const [stopping, setStopping] = useState(false)
  const [connection, setConnection] = useState<Connection>()
  const [status, setStatus] = useState<Status>()
  const [error, setError] = useState('')
  const [refreshed, setRefreshed] = useState(0)
  const [refreshFailed, setRefreshFailed] = useState(false)
  const [statusUnavailable, setStatusUnavailable] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const [exporting, setExporting] = useState(false)
  const refresh = useRef(onImported)
  const teardown = useRef<(() => Promise<void>) | undefined>(undefined)
  refresh.current = onImported

  useEffect(() => {
    if (!enabled) return
    const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), value => value.toString(16).padStart(2, '0')).join('')
    let disposed = false
    let timer = 0
    let close: Promise<void> | undefined
    setError('')
    setStatus(undefined)
    setDownloading(false)
    setRefreshed(0)
    setRefreshFailed(false)
    setStatusUnavailable(false)
    let lastImported = 0
    const library = irSyncRefresh(() => refresh.current(), (count, ok) => {
      if (disposed) return
      setRefreshFailed(!ok)
      if (ok) setRefreshed(count)
    })
    const start = invoke<Connection>('irSyncStart', { sessionId: id })
    const stop = () => {
      if (close) return close
      disposed = true
      window.clearTimeout(timer)
      close = start.then(() => invoke<Status | null>('irSyncStop', { sessionId: id }), () => null)
        .then(result => library.finish(result?.imported ?? lastImported))
        .then(() => {})
      return close
    }
    teardown.current = stop
    const poll = async () => {
      try {
        const next = await invoke<Status | null>('irSyncStatus', { sessionId: id })
        if (disposed) return
        setStatusUnavailable(!next)
        if (next) {
          setStatus(next)
          lastImported = next.imported
          void library.observe(next.imported)
        }
      } catch {
        if (!disposed) setStatusUnavailable(true)
      } finally {
        if (!disposed) timer = window.setTimeout(() => void poll(), 350)
      }
    }
    void start.then(next => {
      if (disposed) return
      setConnection(next)
      void poll()
    }).catch(reason => {
      if (!disposed) setError(reason instanceof Error ? reason.message : ui("无法启动 IR Sync。"))
    })
    return () => { void stop().catch(() => {}) }
  }, [enabled])

  const qr = useMemo(() => connection
    ? irSyncQrSvg(downloading ? irSyncDownloadUrl(connection) : irSyncQrPayload(connection))
    : undefined, [connection, downloading])

  async function exportApk() {
    setExporting(true)
    try {
      await invoke<boolean>('irSyncExportApk')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : ui("无法导出 IR Sync 安装包。"))
    } finally {
      setExporting(false)
    }
  }

  const received = status?.imported ?? 0
  const hasFiles = received > 0
  const receiving = !!status?.active
  const ready = enabled && !!connection && !statusUnavailable && !stopping
  const inBatch = status?.batch && batchState(status.batch).pending
  const updated = ready && hasFiles && !receiving && !inBatch && refreshed >= received
  const countLabel = received === 1 ? ui("本次已入库 1 项") : ui("本次已入库 {} 项", received)

  return <section className="cs-phone-wireless cs-ir-sync" aria-label={ui("IR Sync 极速直连")}>
    <div className="cs-phone-row">
      <strong>{ui("IR Sync 极速直连")}</strong>
      <span role="status" className="ir-sync-feedback" data-updated={updated} aria-atomic="true">
        {updated && <CheckCircle2 size={15} aria-hidden="true"/>}
        {stopping ? ui("正在停止…") : !enabled || error && !connection ? ui("接收已停止") :
          statusUnavailable ? ui("无法读取接收状态。") : receiving || inBatch ? ui("正在接收") :
          hasFiles ? countLabel : status?.connected ? ui("手机已连接") :
          connection ? ui("等待扫码") : ui("正在启动接收服务…")}
      </span>
    </div>
    {status && <SyncFeedback status={status} ready={ready} refreshed={refreshed} view={onView}/>}
    {qr && connection && <div className="cs-ir-sync-connection">
      <svg viewBox={`0 0 ${qr.size} ${qr.size}`} width="200" height="200" role="img"
        aria-label={downloading ? ui("IR Sync 下载二维码") : ui("IR Sync 连接二维码")} shapeRendering="crispEdges">
        <rect width={qr.size} height={qr.size} fill="#fff" />
        <path d={qr.path} fill="#111" />
      </svg>
      <div>
        <p className="ir-sync-message">{receiving || inBatch ? countLabel :
          hasFiles && ready ? (updated ? ui("手机相册已更新，可以继续同步。") :
            refreshFailed ? ui("文件已保存，正在重试刷新相册。") : ui("正在更新手机相册…")) :
          downloading ? ui("请使用手机自带相机或浏览器扫码下载。") :
          status?.connected ? ui("请在手机上选择相册，开始同步。") :
          ui("让手机与电脑连接同一局域网，再用手机端 IR Sync 扫码。")}</p>
        <p className="cs-num">{connection.pcName} · {connection.ip}:{connection.port}</p>
        <p className="cs-phone-path" title={connection.directory}>{connection.directory}</p>
      </div>
    </div>}
    {connection && downloading && <MigrationNotice/>}
    {status && <p className="cs-num" aria-live="off">
      {!enabled && hasFiles && <>{countLabel} · </>}
      {ui("已接收 {}", formatCompactBytes(status.receivedBytes))}

    </p>}
    {error && <p role="alert">{error}</p>}
    <div className="cs-phone-row">
      {connection && <button className="cs-ghost-btn" onClick={() => setDownloading(value => !value)}>
        {downloading ? ui("连接二维码") : ui("下载手机端 App")}
      </button>}
      {connection && downloading && <button className="cs-ghost-btn" disabled={exporting} onClick={() => void exportApk()}>
        {ui("导出 APK 到本地")}
      </button>}
      {enabled ? <button className="cs-ghost-btn" disabled={stopping} onClick={() => {
        setStopping(true)
        setConnection(undefined)
        void Promise.resolve(teardown.current?.()).catch(reason => {
          setError(reason instanceof Error ? reason.message : ui("无法停止接收服务。"))
        }).finally(() => { setEnabled(false); setStopping(false) })
      }}>{stopping ? ui("正在停止…") : ui("停止接收")}</button>
        : <button className="cs-primary-btn" onClick={() => setEnabled(true)}>{ui("开始接收")}</button>}
    </div>
  </section>
}
