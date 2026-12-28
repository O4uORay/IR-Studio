import { tr as ui, useInterfaceLanguage as useUiLocale } from '../../utils/uiLanguage.ts'
import { useEffect, useRef } from 'react'
import { ChevronDown, ChevronUp, Search, X } from 'lucide-react'

export function NotebookFindBar({
  open,
  query,
  totalMatches,
  activeIndex,
  focusToken,
  onQueryChange,
  onPrev,
  onNext,
  onClose
}: {
  open: boolean
  query: string
  totalMatches: number
  activeIndex: number
  focusToken: number
  onQueryChange: (next: string) => void
  onPrev: () => void
  onNext: () => void
  onClose: () => void
}) {
  useUiLocale()

  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    const raf = window.requestAnimationFrame(() => {
      const el = inputRef.current
      if (!el) return
      el.focus()
      el.select()
    })
    return () => window.cancelAnimationFrame(raf)
  }, [open, focusToken])

  if (!open) return null

  const hasQuery = query.trim().length > 0
  const countText = !hasQuery
    ? ''
    : totalMatches > 0
      ? `${activeIndex + 1} / ${totalMatches}`
      : ui("无匹配")

  return (
    <div
      className="cs-nb-find-bar cs-anim-pop"
      role="search"
      aria-label={ui("在笔记中搜索关键词")}
      data-notebook-find-bar="true"
      onPointerDown={e => e.stopPropagation()}
    >
      <Search size={13} className="cs-nb-find-icon" aria-hidden="true" />
      <input
        ref={inputRef}
        type="text"
        className="cs-nb-find-input"
        data-notebook-find-input="true"
        aria-label={ui("搜索笔记关键词")}
        placeholder={ui("搜索关键词…")}
        value={query}
        onChange={e => onQueryChange(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            onClose()
            return
          }
          if (e.key === 'Enter' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            e.stopPropagation()
            if (e.key === 'ArrowUp' || (e.key === 'Enter' && e.shiftKey)) {
              onPrev()
            } else {
              onNext()
            }
          }
        }}
      />
      {hasQuery && (
        <span
          className={`cs-nb-find-count cs-num ${totalMatches === 0 ? 'is-empty' : ''}`}
          data-notebook-find-count="true"
          aria-live="polite"
        >
          {countText}
        </span>
      )}
      <div className="cs-nb-find-actions">
        <button
          type="button"
          className="cs-nb-find-btn"
          aria-label={ui("上一个匹配")}
          title={ui("上一个 (Shift+Enter / ↑)")}
          data-notebook-find-prev="true"
          disabled={totalMatches === 0}
          onClick={onPrev}
        >
          <ChevronUp size={13} />
        </button>
        <button
          type="button"
          className="cs-nb-find-btn"
          aria-label={ui("下一个匹配")}
          title={ui("下一个 (Enter / ↓)")}
          data-notebook-find-next="true"
          disabled={totalMatches === 0}
          onClick={onNext}
        >
          <ChevronDown size={13} />
        </button>
        <button
          type="button"
          className="cs-nb-find-btn"
          aria-label={ui("关闭搜索")}
          title={ui("关闭 (Esc)")}
          data-notebook-find-close="true"
          onClick={onClose}
        >
          <X size={13} />
        </button>
      </div>
    </div>
  )
}
