import { tr as ui, useInterfaceLanguage as useUiLocale } from '../../../utils/uiLanguage.ts'
import { memo, useEffect } from 'react'
import { AlertCircle, CheckCircle2, Info, Loader2, RotateCcw, Sparkles, X } from 'lucide-react'

export type FeedbackTone = 'info' | 'success' | 'loading' | 'error'

export interface EditorFeedbackNotice {
  id: number
  tone: FeedbackTone
  message: string
  detail?: string
  actionLabel?: string
  onAction?: () => void
  /** Auto-dismiss delay in ms (0 = sticky until replaced/dismissed) */
  durationMs?: number
}

interface EditorFeedbackToastProps {
  notice: EditorFeedbackNotice | null
  onDismiss: () => void
}

/**
 * Reusable lightweight non-blocking operation feedback toast (Section 8).
 * Distinguishes info / success / loading / error + supports one-click undo/retry actions
 * without intrusive modal dialogs or message stacking.
 */
export const EditorFeedbackToast = memo(function EditorFeedbackToast({
  notice,
  onDismiss
}: EditorFeedbackToastProps) {
  useUiLocale()

  useEffect(() => {
    if (!notice || notice.tone === 'loading' || notice.durationMs === 0) return
    const ms = notice.durationMs ?? (notice.tone === 'error' ? 4500 : notice.actionLabel ? 3200 : 2000)
    const timer = window.setTimeout(onDismiss, ms)
    return () => window.clearTimeout(timer)
  }, [notice, onDismiss])

  if (!notice) return null

  return (
    <div
      className={`iep-feedback-toast is-${notice.tone}`}
      role={notice.tone === 'error' ? 'alert' : 'status'}
      aria-live={notice.tone === 'error' ? 'assertive' : 'polite'}
      data-editor-feedback={notice.tone}
    >
      <span className="iep-ft-icon" aria-hidden="true">
        {notice.tone === 'loading' && <Loader2 size={14} className="iep-spin" />}
        {notice.tone === 'success' && <CheckCircle2 size={14} />}
        {notice.tone === 'error' && <AlertCircle size={14} />}
        {notice.tone === 'info' && <Info size={14} />}
      </span>
      <div className="iep-ft-copy">
        <strong>{notice.message}</strong>
        {notice.detail && <span>{notice.detail}</span>}
      </div>
      {notice.actionLabel && notice.onAction && (
        <button
          type="button"
          className="sk-btn iep-ft-action"
          onClick={() => {
            notice.onAction?.()
            onDismiss()
          }}
        >
          <RotateCcw size={12} />
          <span>{notice.actionLabel}</span>
        </button>
      )}
      {notice.tone !== 'loading' && (
        <button
          type="button"
          className="iep-ft-close"
          aria-label={ui("关闭提示")}
          onClick={onDismiss}
        >
          <X size={12} />
        </button>
      )}
    </div>
  )
})

interface OnboardingHintBannerProps {
  visible: boolean
  onOpenToolLibrary: () => void
  onDismiss: () => void
}

/**
 * Dismissible beginner guidance strip for first-time creative studio users.
 */
export const OnboardingHintBanner = memo(function OnboardingHintBanner({
  visible,
  onOpenToolLibrary,
  onDismiss
}: OnboardingHintBannerProps) {
  useUiLocale()

  if (!visible) return null
  return (
    <div className="iep-onboarding-pill" role="note" data-editor-onboarding="true">
      <Sparkles size={13} className="iep-ob-icon" />
      <span>
        <strong>{ui("快速上手：")}</strong>{ui("左侧点选外观预设，或从右侧")}
        <button type="button" className="iep-ob-link" onClick={onOpenToolLibrary}>{ui("「效果」")}</button>
        {ui("单击 / 拖入效果到底部效果链；也可在「图层」新建调整图层或文字。")}
      </span>
      <button
        type="button"
        className="sk-btn iep-ob-dismiss"
        onClick={onDismiss}
        title={ui("不再显示新手引导")}
      >
        {ui("知道了")}
      </button>
    </div>
  )
})
