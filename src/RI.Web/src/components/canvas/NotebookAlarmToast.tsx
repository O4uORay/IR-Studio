import { tr as ui, useInterfaceLanguage as useUiLocale } from '../../utils/uiLanguage.ts'
import {useIslandEnabled} from '../../widgets/island/islandMusic'
import { useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { ArrowUpRight, BellRing, Check } from 'lucide-react'
import { formatAlarmDateTime } from '../../utils/notebookModel'
import { notebookStore } from '../../utils/notebookStore'
import '../../styles/notebook-workspace.css'

/**
 * Top-layer Portal floating reminder card for triggered notebook alarms.
 * Subscribes exclusively to notebookStore via useSyncExternalStore (zero App/Gallery re-renders).
 */
export function NotebookAlarmToast({
  onNavigateNotebook
}: {
  onNavigateNotebook: (day?:string) => void
}) {
  useUiLocale()

  const [blocked, setBlocked] = useState<string>()
  const snap = useSyncExternalStore(notebookStore.subscribe, notebookStore.getSnapshot)
  const island=useIslandEnabled()
  if (island||!snap.activeAlerts.length) return null

  const primary = snap.activeAlerts[0]
  const extraCount = snap.activeAlerts.length - 1

  const node = (
    <div
      className="cs-nb-alarm-portal"
      role="alertdialog"
      aria-live="assertive"
      aria-label={ui("笔记本定时提醒")}
    >
      <div className="cs-nb-alarm-card">
        <div className="cs-nb-alarm-head">
          <span className="cs-nb-alarm-tag">
            <span className="cs-nb-alarm-pulse" aria-hidden="true" />
            <BellRing size={14} />
            <span>{primary.journalDay?ui("日程提醒"):ui("笔记本提醒")}{extraCount > 0 ? ` (+${extraCount})` : ''}</span>
          </span>
          <span className="cs-nb-alarm-time cs-num">{formatAlarmDateTime(primary.triggerAt)}</span>
        </div>

        <div className="cs-nb-alarm-body">
          <h4 className="cs-nb-alarm-title">{primary.noteTitle}</h4>
          <p className="cs-nb-alarm-detail">{primary.detailText}</p>
          {blocked===primary.alertKey && document.querySelector('[data-journal-dirty="true"]') &&
            <p className="cs-nb-alarm-detail">{ui("请先保存或取消日志编辑")}</p>}
        </div>

        <div className="cs-nb-alarm-actions">
          <button
            type="button"
            className="cs-nb-btn"
            aria-label={ui("确认提醒")}
            onClick={() => notebookStore.confirmActiveAlerts()}
          >
            <Check size={14} />
            <span>{ui("确认")}</span>
          </button>
          <button
            type="button"
            className="cs-nb-btn primary"
            aria-label={primary.journalDay?ui("查看日志"):ui("立即查看笔记")}
            onClick={() => {
              // Keep a journal draft in place when navigating from another alarm.
              if (document.querySelector('[data-journal-dirty="true"]')) {
                setBlocked(primary.alertKey)
                document.querySelector<HTMLElement>('.jr-editor .jr-title')?.focus()
                return
              }
              notebookStore.inspectActiveAlert(primary)
              onNavigateNotebook(primary.journalDay)
            }}
          >
            <span>{ui("立即查看")}</span>
            <ArrowUpRight size={14} />
          </button>
        </div>
      </div>
    </div>
  )

  return typeof document !== 'undefined' ? createPortal(node, document.body) : node
}
