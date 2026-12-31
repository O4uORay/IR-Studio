import { tr as ui, useInterfaceLanguage as useUiLocale } from '../../utils/uiLanguage.ts'
import { Fragment, memo, useLayoutEffect, useRef } from 'react'
import {manageWidgets} from '../../widgets/WidgetRuntime'
import {useStudioFeature} from '../../hooks/useStudioFeature.ts'
import { LayoutGrid, Minus, Moon, Square, Sun, X } from 'lucide-react'
import { GeminiTitlebarSkinButton } from '../../themes/GeminiSkinSwitcher'
import { BrandMark06 } from '../../themes/BrandMark06'
import { getGeminiSkinMeta, type GeminiSkinId, type ThemeDecorIntensity } from '../../themes/geminiSkins'

type WindowAction = () => void | Promise<unknown>

export type BreadcrumbSegment = {
  id: string
  label: string
  title?: string
  onClick?: () => void
}

type CanvasTitleBarProps = {
  breadcrumb: string
  breadcrumbs?: readonly BreadcrumbSegment[]
  itemCount?: number
  theme: 'dark' | 'light'
  onHome?: () => void
  onDrag: WindowAction
  onMinimize: WindowAction
  onMaximize: WindowAction
  onClose: WindowAction
  onToggleTheme: () => void
  decorIntensity?: ThemeDecorIntensity
  onChangeDecorIntensity?: (next: ThemeDecorIntensity) => void
  skin?: GeminiSkinId
  onSelectSkin?: (next: GeminiSkinId) => void
}

export const CanvasTitleBar = memo(function CanvasTitleBar({
  breadcrumb,
  breadcrumbs,
  itemCount,
  theme,
  onHome,
  onDrag,
  onMinimize,
  onMaximize,
  onClose,
  onToggleTheme,
  skin,
  decorIntensity, onChangeDecorIntensity,
  onSelectSkin
}: CanvasTitleBarProps) {
  useUiLocale()
  const widgetsEnabled=useStudioFeature('widgets')

  const titlebar = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const header = titlebar.current
    const shell = header?.parentElement
    if (!header || !shell) return
    // The toolbar wrapper and drawer shells own the blank top-row pixels.
    // Route only those bare surfaces to the host, never toolbar descendants.
    const caption = (event: MouseEvent) => {
      if (event.button !== 0 || event.defaultPrevented || !(event.target instanceof Element) ||
          !event.target.matches('.cs-floating-bar-wrap, .cs-drawer-shell')) return
      const bounds = header.getBoundingClientRect()
      if (event.clientY < bounds.top || event.clientY >= bounds.bottom) return
      event.preventDefault()
      if (event.type === 'dblclick') void onMaximize()
      else void onDrag()
    }
    shell.addEventListener('mousedown', caption)
    shell.addEventListener('dblclick', caption)
    return () => {
      shell.removeEventListener('mousedown', caption)
      shell.removeEventListener('dblclick', caption)
    }
  }, [onDrag, onMaximize])

  const segments: readonly BreadcrumbSegment[] = breadcrumbs && breadcrumbs.length > 0
    ? breadcrumbs
    : [{ id: 'current', label: breadcrumb, title: breadcrumb }]

  return (
    <header
      ref={titlebar}
      className="cs-titlebar"
      onMouseDown={e => {
        const target = e.target as HTMLElement
        if (e.button === 0 && !target.closest('button,input,textarea,select,a,[data-no-drag]')) {
          e.preventDefault()
          void onDrag()
        }
      }}
      onDoubleClick={e => {
        const target = e.target as HTMLElement
        if (!target.closest('button,input,textarea,select,a,[data-no-drag]')) {
          void onMaximize()
        }
      }}
    >
      <nav className="cs-titlebar-left cs-titlebar-pill" aria-label={ui("当前路径导航")}>
        <button
          type="button"
          className="cs-flat-mark cs-flat-mark-btn gm-titlebar-brand-btn"
          aria-label={ui("IR Studio · 返回全部素材")}
          title={ui("IR Studio · 返回全部素材")}
          data-no-drag
          onClick={() => onHome?.()}
        >
          <BrandMark06 size={18} opticalSmall className="gm-titlebar-logo-06" />
          <span className="cs-flat-tip" role="tooltip">IR Studio</span>
        </button>

        <span className="cs-breadcrumb-sep" aria-hidden="true">/</span>

        <div className="cs-breadcrumb-trail">
          {segments.map((seg, index) => {
            const isLast = index === segments.length - 1
            const clickable = Boolean(seg.onClick)
            return (
              <Fragment key={seg.id}>
                {index > 0 && <span className="cs-breadcrumb-sep" aria-hidden="true">/</span>}
                {clickable ? (
                  <button
                    type="button"
                    className={`cs-breadcrumb-btn ${isLast ? 'is-current' : 'is-ancestor'}`}
                    title={seg.title ?? seg.label}
                    aria-current={isLast ? 'page' : undefined}
                    data-no-drag
                    data-breadcrumb-id={seg.id}
                    onClick={e => {
                      e.stopPropagation()
                      seg.onClick?.()
                    }}
                  >
                    <span>{seg.label}</span>
                  </button>
                ) : (
                  <span
                    className="cs-breadcrumb-current"
                    title={seg.title ?? seg.label}
                    aria-current={isLast ? 'page' : undefined}
                  >
                    {seg.label}
                  </span>
                )}
              </Fragment>
            )
          })}
        </div>

        {typeof itemCount === 'number' && (
          <span className="cs-breadcrumb-count cs-num" aria-label={ui("共 {} 项素材", itemCount)}>
            · {itemCount}
          </span>
        )}
        {widgetsEnabled&&<>
        <span className="cs-titlebar-sep" aria-hidden="true" />
        <button className="cs-icon-btn dw-launch" type="button" data-widget-launch data-no-drag
          title={ui('桌面小组件')} aria-label={ui('桌面小组件')} onClick={manageWidgets}>
          <LayoutGrid size={15} strokeWidth={1.7}/>
        </button>
        </>}
      </nav>

      <div className="cs-titlebar-right cs-titlebar-pill" data-no-drag>
        {skin && onSelectSkin && (
          <>
            <GeminiTitlebarSkinButton skin={skin} onSelectSkin={onSelectSkin} decorIntensity={decorIntensity} onChangeDecorIntensity={onChangeDecorIntensity} />
            <span className="cs-titlebar-sep" aria-hidden="true" />
          </>
        )}
        {(!skin || getGeminiSkinMeta(skin).polarity === 'auto') && <button
          className="cs-icon-btn cs-titlebar-theme-btn"
          title={theme === 'dark' ? ui("切换为象牙浅色主题") : ui("切换为暖炭深色主题")}
          aria-label={ui("切换主题")}
          onClick={onToggleTheme}
        >
          {theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
        </button>}
        <span className="cs-titlebar-sep" aria-hidden="true" />
        {/* Native Windows 11 caption buttons wired to real WPF host window actions */}
        <div className="cs-win11-controls">
          <button
            className="win11-btn window-minimize"
            title={ui("最小化")}
            aria-label={ui("最小化")}
            onClick={() => void onMinimize()}
          >
            <Minus size={13} strokeWidth={1.65} />
          </button>
          <button
            className="win11-btn window-maximize"
            title={ui("最大化或还原")}
            aria-label={ui("最大化或还原")}
            onClick={() => void onMaximize()}
          >
            <Square size={10.5} strokeWidth={1.65} />
          </button>
          <button
            className="win11-btn window-close"
            title={ui("关闭")}
            aria-label={ui("关闭")}
            onClick={() => void onClose()}
          >
            <X size={13.5} strokeWidth={1.65} />
          </button>
        </div>
      </div>
    </header>
  )
})
