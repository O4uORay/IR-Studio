import { tr as ui, useInterfaceLanguage as useUiLocale } from '../../utils/uiLanguage.ts'
import { useEffect, useState } from 'react'
import { AlarmClock, ChevronLeft, ChevronRight, Minus, Plus, Repeat } from 'lucide-react'
import type { NotebookAlarmRepeat } from '../../utils/notebookModel'
import {
  combineAlarmParts,
  computeAlarmPresetMs,
  formatAlarmDateIso,
  formatAlarmPartsSummary,
  parseAlarmDateIso,
  splitAlarmParts,
  stepAlarmDateDays,
  stepAlarmHour,
  stepAlarmMinute,
  type AlarmDateParts,
  type AlarmPresetKey
} from '../../utils/notebookAlarmTime'
import { PortalPopover } from './PortalPopover'

const HOURS = Array.from({ length: 24 }, (_, i) => i)
const MINUTES = Array.from({ length: 60 }, (_, i) => i)

const PRESETS: ReadonlyArray<{ key: AlarmPresetKey; label: string }> = [
  { key: 'plus15m', get label() { return ui("+15分钟") } },
  { key: 'plus1h', get label() { return ui("+1小时") } },
  { key: 'tonight20', get label() { return ui("今晚 20:00") } },
  { key: 'tomorrow09', get label() { return ui("明天 09:00") } }
]

interface NotebookAlarmPickerProps {
  open: boolean
  anchorEl: HTMLElement | null
  initialTriggerAt: number
  initialRepeat: NotebookAlarmRepeat
  hasExisting: boolean
  title?: string
  onConfirm: (triggerAt: number, repeat: NotebookAlarmRepeat) => void
  onClear?: () => void
  onClose: () => void
}

export function NotebookAlarmPicker({
  open,
  anchorEl,
  initialTriggerAt,
  initialRepeat,
  hasExisting,
  title = ui("设定闹钟提醒"),
  onConfirm,
  onClear,
  onClose
}: NotebookAlarmPickerProps) {
  useUiLocale()

  const [parts, setParts] = useState<AlarmDateParts>(() => splitAlarmParts(initialTriggerAt))
  const [repeat, setRepeat] = useState<NotebookAlarmRepeat>(initialRepeat)

  useEffect(() => {
    if (!open) return
    setParts(splitAlarmParts(initialTriggerAt))
    setRepeat(initialRepeat)
  }, [open, initialTriggerAt, initialRepeat])

  const applyPreset = (key: AlarmPresetKey) => {
    setParts(splitAlarmParts(computeAlarmPresetMs(key)))
  }

  const handleConfirm = () => {
    onConfirm(combineAlarmParts(parts), repeat)
  }

  return (
    <PortalPopover
      open={open}
      anchorEl={anchorEl}
      className="cs-nb-alarm-popover cs-anim-pop"
      role="dialog"
      ariaLabel={title}
      align="end"
      placement="bottom"
      offset={8}
      minWidth={324}
      maxWidth={348}
      onClose={onClose}
    >
      <div className="cs-nb-alarm-picker-body" data-notebook-alarm-editor="true">
        <div className="cs-nb-alarm-picker-head">
          <span className="cs-nb-alarm-picker-title">
            <AlarmClock size={14} style={{ color: 'var(--accent)' }} />
            <span>{title}</span>
          </span>
          <span className="cs-nb-alarm-picker-preview cs-num" data-alarm-picker-preview="true">
            {formatAlarmPartsSummary(parts)}
          </span>
        </div>

        <div className="cs-nb-alarm-presets" role="group" aria-label={ui("快捷时间预设")}>
          {PRESETS.map(p => (
            <button
              key={p.key}
              type="button"
              className="cs-nb-alarm-preset-chip"
              data-alarm-preset={p.key}
              onClick={() => applyPreset(p.key)}
            >
              {p.label}
            </button>
          ))}
        </div>

        <div className="cs-nb-alarm-row">
          <span className="cs-nb-alarm-field-label">{ui("日期")}</span>
          <div className="cs-nb-alarm-date-ctrl">
            <button
              type="button"
              className="cs-nb-alarm-step-btn"
              aria-label={ui("前一天")}
              title={ui("前一天")}
              onClick={() => setParts(prev => stepAlarmDateDays(prev, -1))}
            >
              <ChevronLeft size={13} />
            </button>
            <input
              type="date"
              className="cs-nb-alarm-date-input cs-num"
              aria-label={ui("提醒日期")}
              value={formatAlarmDateIso(parts)}
              onChange={e => setParts(prev => parseAlarmDateIso(e.target.value, prev))}
            />
            <button
              type="button"
              className="cs-nb-alarm-step-btn"
              aria-label={ui("后一天")}
              title={ui("后一天")}
              onClick={() => setParts(prev => stepAlarmDateDays(prev, 1))}
            >
              <ChevronRight size={13} />
            </button>
          </div>
        </div>

        <div className="cs-nb-alarm-row">
          <span className="cs-nb-alarm-field-label">{ui("时间")}</span>
          <div className="cs-nb-alarm-time-ctrl">
            <div className="cs-nb-alarm-unit">
              <button
                type="button"
                className="cs-nb-alarm-step-btn"
                aria-label={ui("小时减一")}
                onClick={() => setParts(prev => stepAlarmHour(prev, -1))}
              >
                <Minus size={12} />
              </button>
              <select
                className="cs-nb-alarm-num-select cs-num"
                aria-label={ui("提醒小时")}
                value={parts.hour}
                onChange={e => setParts(prev => ({ ...prev, hour: Number(e.target.value) }))}
              >
                {HOURS.map(h => (
                  <option key={h} value={h}>{String(h).padStart(2, '0')} {ui("时")}</option>
                ))}
              </select>
              <button
                type="button"
                className="cs-nb-alarm-step-btn"
                aria-label={ui("小时加一")}
                onClick={() => setParts(prev => stepAlarmHour(prev, 1))}
              >
                <Plus size={12} />
              </button>
            </div>
            <span className="cs-nb-alarm-colon">:</span>
            <div className="cs-nb-alarm-unit">
              <button
                type="button"
                className="cs-nb-alarm-step-btn"
                aria-label={ui("分钟减五")}
                onClick={() => setParts(prev => stepAlarmMinute(prev, -5))}
              >
                <Minus size={12} />
              </button>
              <select
                className="cs-nb-alarm-num-select cs-num"
                aria-label={ui("提醒分钟")}
                value={parts.minute}
                onChange={e => setParts(prev => ({ ...prev, minute: Number(e.target.value) }))}
              >
                {MINUTES.map(m => (
                  <option key={m} value={m}>{String(m).padStart(2, '0')} {ui("分")}</option>
                ))}
              </select>
              <button
                type="button"
                className="cs-nb-alarm-step-btn"
                aria-label={ui("分钟加五")}
                onClick={() => setParts(prev => stepAlarmMinute(prev, 5))}
              >
                <Plus size={12} />
              </button>
            </div>
          </div>
        </div>

        <div className="cs-nb-alarm-row">
          <span className="cs-nb-alarm-field-label">
            <Repeat size={11} />
            {ui("重复")}
          </span>
          <div className="cs-nb-alarm-repeat-seg" role="group" aria-label={ui("重复方式")}>
            <button
              type="button"
              className={`cs-nb-alarm-seg-btn ${repeat === 'none' ? 'active' : ''}`}
              onClick={() => setRepeat('none')}
            >
              {ui("单次")}
            </button>
            <button
              type="button"
              className={`cs-nb-alarm-seg-btn ${repeat === 'daily' ? 'active' : ''}`}
              onClick={() => setRepeat('daily')}
            >
              {ui("每日")}
            </button>
          </div>
        </div>

        <div className="cs-nb-alarm-picker-footer">
          <div className="cs-nb-alarm-footer-left">
            {hasExisting && onClear && (
              <button
                type="button"
                className="cs-nb-btn sm danger"
                data-alarm-picker-clear="true"
                onClick={onClear}
              >
                {ui("清除")}
              </button>
            )}
          </div>
          <div className="cs-nb-alarm-footer-right">
            <button
              type="button"
              className="cs-nb-btn sm ghost"
              data-alarm-picker-cancel="true"
              onClick={onClose}
            >
              {ui("取消")}
            </button>
            <button
              type="button"
              className="cs-nb-btn sm primary"
              data-alarm-picker-confirm="true"
              onClick={handleConfirm}
            >
              {ui("确认")}
            </button>
          </div>
        </div>
      </div>
    </PortalPopover>
  )
}
