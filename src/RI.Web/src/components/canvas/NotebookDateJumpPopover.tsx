import { tr as ui, useInterfaceLanguage as useUiLocale } from '../../utils/uiLanguage.ts'
import { useEffect, useMemo, useState } from 'react'
import { Calendar, ChevronLeft, ChevronRight, Clock, X } from 'lucide-react'
import {
  buildCalendarMonthGrid,
  type NoteDateAnchor,
  type NoteDateGroup
} from '../../utils/notebookNavigation'
import { PortalPopover } from './PortalPopover'

const WEEKDAY_LABELS = ['一', '二', '三', '四', '五', '六', '日']

export function NotebookDateJumpPopover({
  open,
  anchorEl,
  groups,
  onSelectAnchor,
  onClose
}: {
  open: boolean
  anchorEl: HTMLElement | null
  groups: readonly NoteDateGroup[]
  onSelectAnchor: (anchor: NoteDateAnchor) => void
  onClose: () => void
}) {
  const language = useUiLocale()

  const latestGroup = groups[0] ?? null
  const [viewYear, setViewYear] = useState(() => latestGroup?.year ?? new Date().getFullYear())
  const [viewMonth, setViewMonth] = useState(() => latestGroup?.month ?? new Date().getMonth() + 1)
  const [dayCycleCursor, setDayCycleCursor] = useState<Record<string, number>>({})

  // Whenever popover opens or the note's latest date changes, jump calendar to the latest recorded month
  useEffect(() => {
    if (!open || !latestGroup) return
    setViewYear(latestGroup.year)
    setViewMonth(latestGroup.month)
  }, [open, latestGroup?.year, latestGroup?.month])

  const groupByDate = useMemo(() => {
    const map = new Map<string, NoteDateGroup>()
    for (const g of groups) map.set(g.date, g)
    return map
  }, [groups])

  const cells = useMemo(() => buildCalendarMonthGrid(viewYear, viewMonth), [viewYear, viewMonth])

  const stepMonth = (delta: number) => {
    let nextMonth = viewMonth + delta
    let nextYear = viewYear
    if (nextMonth < 1) {
      nextMonth = 12
      nextYear -= 1
    } else if (nextMonth > 12) {
      nextMonth = 1
      nextYear += 1
    }
    setViewYear(nextYear)
    setViewMonth(nextMonth)
  }

  const handleCalendarDayClick = (dateKey: string) => {
    const group = groupByDate.get(dateKey)
    if (!group || group.anchors.length === 0) return
    const idx = (dayCycleCursor[dateKey] ?? 0) % group.anchors.length
    const target = group.anchors[idx]
    setDayCycleCursor(prev => ({ ...prev, [dateKey]: (idx + 1) % group.anchors.length }))
    onSelectAnchor(target)
  }

  return (
    <PortalPopover
      open={open}
      anchorEl={anchorEl}
      className="cs-nb-date-popover cs-anim-pop"
      role="dialog"
      ariaLabel={ui("按日期定位笔记记录")}
      align="end"
      minWidth={316}
      maxWidth={348}
      onClose={onClose}
    >
      <div className="cs-nb-date-panel" data-notebook-date-popover="true">
        <div className="cs-nb-date-head">
          <strong>
            <Calendar size={14} style={{ color: 'var(--accent)' }} />
            <span>{ui("日期定位")}</span>
            <span className="cs-nb-date-total cs-num">{groups.length} {ui("天")}</span>
          </strong>
          <button
            type="button"
            className="cs-nb-btn sm ghost icon-only"
            aria-label={ui("关闭日期定位")}
            onClick={onClose}
          >
            <X size={13} />
          </button>
        </div>

        {/* Mini Calendar highlighting dates present in the current note */}
        <div className="cs-nb-cal" data-notebook-date-calendar="true">
          <div className="cs-nb-cal-nav">
            <button
              type="button"
              className="cs-nb-btn sm ghost icon-only"
              aria-label={ui("上个月")}
              onClick={() => stepMonth(-1)}
            >
              <ChevronLeft size={13} />
            </button>
            <span className="cs-nb-cal-month cs-num">
              {new Intl.DateTimeFormat(language === 'en' ? 'en-US' : 'zh-CN', { year: 'numeric', month: 'long' }).format(new Date(viewYear, viewMonth - 1))}
            </span>
            <button
              type="button"
              className="cs-nb-btn sm ghost icon-only"
              aria-label={ui("下个月")}
              onClick={() => stepMonth(1)}
            >
              <ChevronRight size={13} />
            </button>
          </div>
          <div className="cs-nb-cal-weekdays">
            {WEEKDAY_LABELS.map(label => (
              <span key={label}>{ui(label)}</span>
            ))}
          </div>
          <div className="cs-nb-cal-grid">
            {cells.map((cell, idx) => {
              if (!cell.date || cell.day === null) {
                return <span key={`blank-${idx}`} className="cs-nb-cal-blank" aria-hidden="true" />
              }
              const group = groupByDate.get(cell.date)
              const hasRecords = Boolean(group && group.count > 0)
              return (
                <button
                  key={cell.date}
                  type="button"
                  disabled={!hasRecords}
                  data-notebook-cal-date={cell.date}
                  data-has-records={hasRecords ? 'true' : 'false'}
                  className={`cs-nb-cal-day cs-num ${hasRecords ? 'has-records' : ''}`}
                  title={hasRecords ? ui("{} · {} 条记录（点击跳转）", cell.date, group!.count) : undefined}
                  onClick={() => handleCalendarDayClick(cell.date!)}
                >
                  <span>{cell.day}</span>
                  {hasRecords && <i className="cs-nb-cal-dot" aria-hidden="true" />}
                </button>
              )
            })}
          </div>
        </div>

        {/* Date-grouped record directory */}
        <div className="cs-nb-date-list" data-notebook-date-list="true">
          {groups.map(group => (
            <div key={group.date} className="cs-nb-date-group" data-notebook-date-group={group.date}>
              <div className="cs-nb-date-group-head">
                <span className="cs-nb-date-badge cs-num">
                  <Clock size={10} />
                  {group.date}
                </span>
                {group.count > 1 && (
                  <span className="cs-nb-date-count cs-num">{group.count} {ui("处")}</span>
                )}
              </div>
              <div className="cs-nb-date-entries">
                {group.anchors.map(anchor => (
                  <button
                    key={anchor.id}
                    type="button"
                    className="cs-nb-date-entry"
                    data-notebook-date-jump={anchor.date}
                    data-notebook-date-line={anchor.lineIndex}
                    onClick={() => onSelectAnchor(anchor)}
                  >
                    <span className="cs-nb-date-entry-text">{anchor.preview}</span>
                    <span className="cs-nb-date-entry-line cs-num">L{anchor.lineIndex + 1}</span>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </PortalPopover>
  )
}
