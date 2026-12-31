import { useEffect, useState } from 'react'
import { invoke } from '../../bridge'
import { formatCompactBytes } from '../../utils/phoneImportPreview'
import { tr as localLabel, tr, useInterfaceLanguage } from '../../utils/uiLanguage'
import './cache-preferences.css'

type CacheStatus = {
  path: string
  source: 'profile' | 'custom' | 'app' | 'fallback'
  requestedPath?: string | null
  bytes: number
  failed: number
}
type Action = 'mediaCacheStatus' | 'mediaCacheChoose' | 'mediaCacheReset' | 'mediaCacheClear'

export function CachePreferences() {
  const en = useInterfaceLanguage() === 'en'
  const [status, setStatus] = useState<CacheStatus>()
  const [busy, setBusy] = useState(true)
  const [confirm, setConfirm] = useState(false)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let active = true
    void invoke<CacheStatus>('mediaCacheStatus')
      .then(result => { if (active) setStatus(result) })
      .catch(() => { if (active) setFailed(true) })
      .finally(() => { if (active) setBusy(false) })
    return () => { active = false }
  }, [])

  async function update(method: Action) {
    if (busy) return
    setBusy(true)
    setConfirm(false)
    setFailed(false)
    try {
      const next = await invoke<CacheStatus | null>(method)
      if (next) setStatus(next)
    } catch { setFailed(true) }
    finally { setBusy(false) }
  }

  return <section className="cs-setting-row ir-cache-preferences" aria-busy={busy} data-cache-source={status?.source}>
    <div>
      <strong>{tr('缩略图缓存')}</strong>
      {status && <span className="ir-cache-size">{formatCompactBytes(status.bytes)}</span>}
      {status?.source === 'fallback' && <p role="status" className="ir-cache-warning">
        {en?'The preferred folder is unavailable, unsafe or read-only. IR is using your local user cache. Free up the original location and restart, or choose another folder.':localLabel('首选位置不可写、不可用或不适合作为缓存。已改用当前用户的本地缓存。原位置可用后重启即可重试，也可以另选目录。')}
      </p>}
      {status && <div className="ir-cache-path" dir="auto" title={status.path}>{status.path}</div>}
      <p>{en?'Thumbnails and video previews only. Choosing a folder uses its IR-Cache subfolder. Switching never moves or deletes the previous cache.':localLabel('仅存放缩略图和视频预览。自定义位置会使用所选目录下的 IR-Cache，切换时保留原缓存。')}</p>
      {status?.failed ? <p role="status">{status.failed} {tr('个缓存暂时无法处理，可稍后重试。')}</p> : null}
      {failed && <p role="alert">{en?'Cannot use this location. Choose a writable folder outside the library and database, without links or unrelated files.':localLabel('无法使用该位置。请在素材库和数据库以外选择可写目录，避免链接或已有其他内容的缓存文件夹。')}</p>}
      {confirm && <p className="ir-cache-warning">{en?'Clear only the current previews? They will be rebuilt as needed.':localLabel('仅清理当前目录中的预览缓存？下次浏览时将按需重建。')}</p>}
      <div className="ir-cache-buttons">
        {confirm ? <>
          <button type="button" className="cs-ghost-btn" disabled={busy} onClick={() => void update('mediaCacheClear')}>{tr('确认清理当前缓存')}</button>
          <button type="button" className="cs-ghost-btn" onClick={() => setConfirm(false)}>{tr('取消')}</button>
        </> : <>
          <button type="button" className="cs-ghost-btn" disabled={busy} onClick={() => void update('mediaCacheChoose')}>{tr('更改缓存路径')}</button>
          {(failed || status?.source === 'custom' || status?.source === 'fallback') &&
            <button type="button" className="cs-ghost-btn" disabled={busy} onClick={() => void update('mediaCacheReset')}>{tr('恢复默认')}</button>}
          <button type="button" className="cs-ghost-btn" disabled={busy || !status || failed} onClick={() => setConfirm(true)}>{tr('清理缓存')}</button>
        </>}
      </div>
    </div>
  </section>
}
