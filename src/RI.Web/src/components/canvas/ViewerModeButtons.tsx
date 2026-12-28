import { tr as ui, useInterfaceLanguage as useUiLocale } from '../../utils/uiLanguage.ts'
import { Copy, Maximize, Minimize, PanelTop, PanelTopClose, Square } from 'lucide-react'

export function ViewerModeButtons({
  className,
  pureScreen,
  isMaximized,
  fullscreen,
  showMaximize = true,
  togglePure,
  toggleMaximize,
  toggle
}: {
  className: string
  pureScreen: boolean
  isMaximized?: boolean
  fullscreen: boolean
  showMaximize?: boolean
  togglePure: () => void
  toggleMaximize?: () => void
  toggle: () => void
}) {
  useUiLocale()

  const pureLabel = pureScreen ? ui("退出窗口全屏") : ui("窗口全屏")
  const maxLabel = isMaximized ? ui("还原") : ui("最大化")
  const fullLabel = fullscreen ? ui("退出真全屏") : ui("真全屏")
  return <>
    <button
      type="button"
      className={`${className} ${pureScreen ? 'active' : ''}`}
      data-viewer-pure="true"
      aria-label={pureLabel}
      aria-pressed={pureScreen}
      data-tip={pureLabel}
      onClick={togglePure}
    >
      {pureScreen ? <PanelTop size={14} /> : <PanelTopClose size={14} />}
    </button>
    {showMaximize && toggleMaximize && (
      <button
        type="button"
        className={className}
        data-viewer-maximize="true"
        aria-label={maxLabel}
        data-tip={maxLabel}
        onClick={toggleMaximize}
      >
        {isMaximized ? <Copy size={13} /> : <Square size={13} />}
      </button>
    )}
    <button
      type="button"
      className={`${className} ${fullscreen ? 'active' : ''}`}
      data-viewer-fullscreen="true"
      aria-label={fullLabel}
      aria-pressed={fullscreen}
      data-tip={fullLabel}
      aria-keyshortcuts="F11 Alt+Enter"
      onClick={toggle}
    >
      {fullscreen ? <Minimize size={13} /> : <Maximize size={13} />}
    </button>
  </>
}
