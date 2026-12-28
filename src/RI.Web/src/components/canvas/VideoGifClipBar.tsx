import { tr as ui, useInterfaceLanguage as useUiLocale } from '../../utils/uiLanguage.ts'
import { FolderOpen, Loader2, Repeat, Sparkles, X } from 'lucide-react'
import { formatDuration } from '../../utils/colorAndMedia'
import { MAX_GIF_CLIP_SECONDS } from '../../utils/videoPlaybackMemory'

export function VideoGifClipBar({
  open,
  durationSec,
  currentTimeSec,
  pointA,
  pointB,
  loopPreview,
  exporting,
  outputDir,
  onSetPointA,
  onSetPointB,
  onNudgeA,
  onNudgeB,
  onToggleLoopPreview,
  onJumpTo,
  onPickOutputDir,
  onExport,
  onCancelExport,
  onClose
}: {
  open: boolean
  durationSec: number
  currentTimeSec: number
  pointA: number
  pointB: number
  loopPreview: boolean
  exporting: boolean
  outputDir?: string
  onSetPointA: (sec: number) => void
  onSetPointB: (sec: number) => void
  onNudgeA: (delta: number) => void
  onNudgeB: (delta: number) => void
  onToggleLoopPreview: () => void
  onJumpTo: (sec: number) => void
  onPickOutputDir: () => void
  onExport: () => void
  onCancelExport: () => void
  onClose: () => void
}) {
  useUiLocale()

  if (!open) return null

  const clipDur = Math.max(0, pointB - pointA)
  const dirLabel = outputDir
    ? outputDir.split(/[\\/]/).filter(Boolean).pop() || outputDir
    : 'GIF'

  return (
    <div
      className="cs-gif-clip-bar"
      role="region"
      aria-label={ui("A 到 B 导出 GIF 面板")}
      onClick={e => e.stopPropagation()}
      onPointerDown={e => e.stopPropagation()}
    >
      <div className="cs-gif-clip-row">
        <div className="cs-gif-point-group">
          <button
            type="button"
            className="cs-gif-pill-btn"
            data-tip={ui("将当前播放位置设为起点 A")}
            onClick={() => onSetPointA(currentTimeSec)}
          >
            {ui("设为 A")}
          </button>
          <button type="button" className="cs-gif-nudge-btn" aria-label={ui("起点 A 减 0.2 秒")} onClick={() => onNudgeA(-0.2)}>-</button>
          <button
            type="button"
            className="cs-gif-time-chip cs-num"
            data-tip={ui("跳到起点 A")}
            onClick={() => onJumpTo(pointA)}
          >
            A {formatDuration(pointA)}
          </button>
          <button type="button" className="cs-gif-nudge-btn" aria-label={ui("起点 A 加 0.2 秒")} onClick={() => onNudgeA(0.2)}>+</button>
        </div>

        <span className="cs-gif-arrow" aria-hidden="true">→</span>

        <div className="cs-gif-point-group">
          <button
            type="button"
            className="cs-gif-pill-btn"
            data-tip={ui("将当前播放位置设为终点 B")}
            onClick={() => onSetPointB(currentTimeSec)}
          >
            {ui("设为 B")}
          </button>
          <button type="button" className="cs-gif-nudge-btn" aria-label={ui("终点 B 减 0.2 秒")} onClick={() => onNudgeB(-0.2)}>-</button>
          <button
            type="button"
            className="cs-gif-time-chip cs-num"
            data-tip={ui("跳到终点 B")}
            onClick={() => onJumpTo(pointB)}
          >
            B {formatDuration(pointB)}
          </button>
          <button type="button" className="cs-gif-nudge-btn" aria-label={ui("终点 B 加 0.2 秒")} onClick={() => onNudgeB(0.2)}>+</button>
        </div>

        <span className="cs-gif-duration-tag cs-num" title={ui("区间最长 {} 秒", MAX_GIF_CLIP_SECONDS)}>
          {clipDur.toFixed(1)}s / {MAX_GIF_CLIP_SECONDS}s
        </span>

        <div className="cs-gif-actions">
          <button
            type="button"
            className={`cs-gif-pill-btn ${loopPreview ? 'active' : ''}`}
            data-tip={ui("循环预览 A→B 片段")}
            onClick={onToggleLoopPreview}
          >
            <Repeat size={12} />
            <span>{ui("循环预览")}</span>
          </button>

          <button
            type="button"
            className="cs-gif-pill-btn"
            data-tip={outputDir ? ui("保存目录：{}（点击更改）", outputDir) : ui("默认保存至 IR 专属导出目录 Exports\\GIF（点击更改）")}
            onClick={onPickOutputDir}
          >
            <FolderOpen size={12} />
            <span>{dirLabel}</span>
          </button>

          {exporting ? (
            <button
              type="button"
              className="cs-gif-export-btn cancelling"
              onClick={onCancelExport}
            >
              <Loader2 size={12} className="cs-spin" />
              <span>{ui("取消导出")}</span>
            </button>
          ) : (
            <button
              type="button"
              className="cs-gif-export-btn"
              disabled={durationSec <= 0 || clipDur < 0.2}
              onClick={onExport}
            >
              <Sparkles size={12} />
              <span>{ui("导出 GIF")}</span>
            </button>
          )}

          <button
            type="button"
            className="cs-gif-close-btn"
            aria-label={ui("关闭导出 GIF 模式")}
            onClick={onClose}
          >
            <X size={13} />
          </button>
        </div>
      </div>
    </div>
  )
}
