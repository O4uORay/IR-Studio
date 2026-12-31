import { EditorThemeChoices, EditorThemeToggle } from './canvas/EditorThemeControls'
import { useEditorTheme } from './canvas/useEditorTheme'
import { tr as localLabel, tr, useInterfaceLanguage, inEnglish } from '../utils/uiLanguage'
import { useCallback, useEffect, useRef, useState } from 'react'
import { FolderOpen, Maximize2, Minimize2, Minus, X } from 'lucide-react'
import {
  invoke,
  onPrismCloseRequested,
  onPrismPayload,
  onWindowPresentationChanged,
  prismConfirmClose,
  prismReady,
  prismSetDirty,
  prismSetTitle,
  startWindowDrag
} from '../bridge'
import type { Asset } from '../types'
import { normalizeHandoffDraft, type PrismHandoffDraft } from '../utils/prismHandoff'
import ImageEditor from './canvas/ImageEditor'
import '../styles/image-editor.css'

import type { PersonMatte } from '../utils/personMatte'
interface IncomingPrismPayload {
  cutout?: PersonMatte
  asset?: Asset | null
  handoff?: PrismHandoffDraft | null
}

interface ActivePrismSession {
  cutout?: PersonMatte
  asset: Asset
  handoff?: PrismHandoffDraft
  seq: number
}

/**
 * Dedicated standalone native Windows window root for IR Prism (window.__IR_WINDOW_MODE__ === 'prism').
 * - Shares WebView2 environment & embedded bundle without loading main library or audio player.
 * - Preserves pending switch asset + handoff draft cleanly when current image has unsaved edits.
 */
export function StandalonePrismApp() {
  useInterfaceLanguage()
  const [session, setSession] = useState<ActivePrismSession | null>(null)
  const [isDirty, setIsDirty] = useState(false)
  const [isMaximized, setIsMaximized] = useState(false)
  const [pendingSwitch, setPendingSwitch] = useState<{ asset: Asset; handoff?: PrismHandoffDraft; cutout?:PersonMatte } | null>(null)
  const [pendingWindowClose, setPendingWindowClose] = useState(false)
  const [welcomeError, setWelcomeError] = useState('')
  const seqRef = useRef(0)
  const isDirtyRef = useRef(false)
  const sessionRef = useRef<ActivePrismSession | null>(null)

  isDirtyRef.current = isDirty
  sessionRef.current = session

  const openAssetImmediately = useCallback((asset: Asset, handoff?: PrismHandoffDraft,cutout?:PersonMatte) => {
    seqRef.current += 1
    setWelcomeError('')
    setPendingSwitch(null)
    setPendingWindowClose(false)
    setIsDirty(false)
    void prismSetDirty(false).catch(() => {})
    setSession({ asset, cutout, handoff: normalizeHandoffDraft(handoff), seq: seqRef.current })
    void prismSetTitle(`IR Prism · ${asset.name}`).catch(() => {})
  }, [])

  const requestOpenAsset = useCallback((asset: Asset, handoff?: PrismHandoffDraft,cutout?:PersonMatte) => {
    const cleanHandoff = normalizeHandoffDraft(handoff)
    const cur = sessionRef.current
    // If another image (or new handoff draft) arrives while current image has unsaved changes,
    // stash the incoming target + handoff intact and let ImageEditor prompt Save / Discard / Cancel.
    if (cur && isDirtyRef.current) {
      setPendingWindowClose(false)
      setPendingSwitch({ asset, handoff: cleanHandoff,cutout })
      return
    }
    openAssetImmediately(asset, cleanHandoff,cutout)
  }, [openAssetImmediately])

  useEffect(() => {
    const offPayload = onPrismPayload(raw => {
      const data = (raw ?? {}) as IncomingPrismPayload
      if (data.asset && typeof data.asset.path === 'string' && data.asset.path) {
        requestOpenAsset({...data.asset,initialLayers:(raw as {layers?:string[]}).layers} as Asset, data.handoff ?? undefined,data.cutout)
      }
    })
    const offClose = onPrismCloseRequested(() => {
      if (sessionRef.current && isDirtyRef.current) {
        setPendingSwitch(null)
        setPendingWindowClose(true)
      } else {
        void prismConfirmClose(true).catch(() => {})
      }
    })
    const offWin = onWindowPresentationChanged(state => {
      setIsMaximized(state.isMaximized || state.fullscreen)
    })

    void invoke<{ isMaximized?: boolean; fullscreen?: boolean }>('windowGetState')
      .then(s => { if (s) setIsMaximized(Boolean(s.isMaximized || s.fullscreen)) })
      .catch(() => {})
    void prismReady().catch(() => {})

    return () => {
      offPayload()
      offClose()
      offWin()
    }
  }, [requestOpenAsset])

  const handleDirtyChange = useCallback((dirty: boolean) => {
    setIsDirty(dirty)
    void prismSetDirty(dirty).catch(() => {})
  }, [])

  const handlePickLocalFile = useCallback(async () => {
    try {
      setWelcomeError('')
      const picked = await invoke<Asset | null>('imageEditorPickLocalFile')
      if (picked && picked.path) {
        requestOpenAsset(picked)
      }
    } catch (err) {
      setWelcomeError((err as Error).message || tr("无法打开所选图片"))
    }
  }, [requestOpenAsset])

  const handlePendingCloseResolved = useCallback((proceed: boolean) => {
    if (pendingSwitch) {
      const target = pendingSwitch
      setPendingSwitch(null)
      if (proceed) {
        openAssetImmediately(target.asset, target.handoff,target.cutout)
      }
      return
    }
    if (pendingWindowClose) {
      setPendingWindowClose(false)
      void prismConfirmClose(proceed).catch(() => {})
    }
  }, [pendingSwitch, pendingWindowClose, openAssetImmediately])

  const handleEditorClose = useCallback(() => {
    void prismSetDirty(false).catch(() => {})
    void prismConfirmClose(true).catch(() => {})
  }, [])

  if (session) {
    const pendingReason = pendingSwitch ? 'switch' : pendingWindowClose ? 'window' : undefined
    return (
      <ImageEditor
        key={`${session.asset.id}:${session.asset.path}:${session.seq}`}
        asset={session.asset}
        standaloneWindow
        initialHandoff={session.handoff} initialCutout={session.cutout}
        windowMaximized={isMaximized}
        onDirtyChange={handleDirtyChange}
        onPickLocalFile={() => void handlePickLocalFile()}
        pendingCloseReason={pendingReason}
        pendingSwitchTitle={pendingSwitch?.asset.name}
        onPendingCloseResolved={handlePendingCloseResolved}
        onClose={handleEditorClose}
      />
    )
  }

  return <PrismWelcome isMaximized={isMaximized} welcomeError={welcomeError} handlePickLocalFile={handlePickLocalFile}/>
}

function PrismWelcome({ isMaximized, welcomeError, handlePickLocalFile }: {
  isMaximized: boolean
  welcomeError: string
  handlePickLocalFile: () => void
}) {
  const appearance = useEditorTheme('prism')
  return (
    <div className="ir-prism-standalone-welcome" data-prism-theme={appearance.tone}>
      <header
        className="prism-topbar prism-welcome-topbar"
        onMouseDown={e => {
          if (e.button !== 0 || e.detail >= 2) return
          if ((e.target as HTMLElement | null)?.closest('button, input, a')) return
          void startWindowDrag().catch(() => {})
        }}
        onDoubleClick={e => {
          if ((e.target as HTMLElement | null)?.closest('button, input, a')) return
          void invoke('windowMaximize').catch(() => {})
        }}
      >
        <div className="prism-brand-wrap">
          <div className="prism-brand-btn" style={{ cursor: 'default' }}>
            <svg className="prism-logo-mark" width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path d="M8 1.6L14.2 13.2H1.8L8 1.6Z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
              <path d="M8 1.6L10.4 13.2" stroke="var(--accent)" strokeWidth="1.2" opacity="0.9" />
            </svg>
            <h1>IR Prism</h1>
          </div>
        </div>
        <div className="prism-win-controls">
          <EditorThemeToggle theme={appearance}/>
          <button type="button" className="prism-tbtn is-icon" title={tr('最小化')} onClick={() => void invoke('windowMinimize').catch(() => {})}>
            <Minus size={14} />
          </button>
          <button
            type="button"
            className="prism-tbtn is-icon"
            title={isMaximized ? tr('还原窗口') : tr('最大化窗口')}
            onClick={() => void invoke('windowMaximize').catch(() => {})}
          >
            {isMaximized ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
          </button>
          <button type="button" className="prism-tbtn is-icon is-win-close" title={tr('关闭 IR Prism')} onClick={() => void prismConfirmClose(true).catch(() => {})}>
            <X size={14} />
          </button>
        </div>
      </header>

      <main className="prism-welcome-stage">
        <div className="prism-welcome-card">
          <div className="prism-welcome-emblem" aria-hidden="true">
            <svg width="44" height="44" viewBox="0 0 32 32" fill="none">
              <path d="M16 4L28 26H4L16 4Z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
              <path d="M16 4L20.5 26" stroke="#5B95FF" strokeWidth="1.5" />
            </svg>
          </div>
          <h2>{tr('IR Prism 专业影像调色')}</h2>
          <p>{inEnglish()?'Open an image, or press E in the viewer to keep editing.':localLabel('打开一张图片，或在查看器按 E 继续编辑。')}</p>
          <div className="prism-welcome-actions">
            <button type="button" className="ie-primary" onClick={() => void handlePickLocalFile()}>
              <FolderOpen size={14} />
              <span>{tr('打开本地图片…')}</span>
            </button>
          </div>
          <EditorThemeChoices theme={appearance}/>
          {welcomeError && <p className="prism-welcome-error" role="alert">{welcomeError}</p>}
        </div>
      </main>
    </div>
  )
}
