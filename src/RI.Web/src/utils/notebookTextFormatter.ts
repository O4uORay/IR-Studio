export type TodoExtractScope = 'core' | 'all'

export interface TodoCandidate {
  key: string
  text: string
  kind: 'checkbox' | 'numbered' | 'heading' | 'bullet'
  alreadyExists: boolean
}

export interface FormatProseResult {
  formatted: string
  changed: boolean
}

/**
 * Strips inline Markdown emphasis/code/link noise while preserving clean human-readable text.
 */
export function stripInlineMarkdownSymbols(line: string): string {
  let s = line
  // Convert markdown links [label](url) -> label
  s = s.replace(/\[([^\]]+)\]\((?:[^()\s]+)\)/g, '$1')
  // Strip paired bold / underline / strike / inline code
  s = s.replace(/\*\*([^*]+)\*\*/g, '$1')
  s = s.replace(/__([^_]+)__/g, '$1')
  s = s.replace(/~~([^~]+)~~/g, '$1')
  s = s.replace(/`([^`]+)`/g, '$1')
  // Clean any leftover stray double-asterisks or backticks
  s = s.replace(/\*\*/g, '').replace(/`/g, '')
  return s.replace(/[ \t]+$/g, '')
}

/**
 * Produces a clean plain-text preview snippet (stripped of Markdown syntax) for loose-leaf note cards.
 */
export function stripMarkdownToPlainSummary(rawText: string, maxLen = 120): string {
  if (!rawText || !rawText.trim()) return ''
  const parts: string[] = []
  for (const rawLine of rawText.split(/\r?\n/)) {
    const t = rawLine.trim()
    if (!t) continue
    if (/^([-*_]){3,}$/.test(t)) continue
    let clean = t
      .replace(/^#{1,6}\s+/, '')
      .replace(/^(?:>\s*)+/, '')
      .replace(/^[-*+•]\s+\[[ xX]\]\s*/, '')
      .replace(/^[-*+•]\s+/, '')
      .replace(/^\d+[.)、]\s+/, '')
    clean = stripInlineMarkdownSymbols(clean).trim()
    if (clean) parts.push(clean)
    if (parts.join(' ').length >= maxLen + 20) break
  }
  const joined = parts.join(' · ').replace(/\s+/g, ' ').trim()
  if (joined.length <= maxLen) return joined
  return `${joined.slice(0, maxLen).trim()}…`
}

/**
 * Deterministic local formatter ("一键排版"):
 * Cleans raw Markdown clutter (**, __, `, leading >, redundant --- dividers, trailing spaces),
 * normalizes headings with clean spacing, converts scattered -/* bullets into crisp "• ",
 * keeps numbered lists tidy, and collapses excessive blank lines.
 */
export function formatNotebookProse(rawText: string): FormatProseResult {
  if (!rawText) return { formatted: '', changed: false }
  const inputLines = rawText.replace(/\r\n?/g, '\n').split('\n')
  const out: string[] = []

  const pushBlankIfNeeded = () => {
    if (out.length > 0 && out[out.length - 1] !== '') {
      out.push('')
    }
  }

  for (let i = 0; i < inputLines.length; i += 1) {
    const raw = inputLines[i]
    const trimmed = raw.trim()

    if (!trimmed) {
      pushBlankIfNeeded()
      continue
    }

    // Drop redundant horizontal rules (---, ***, ___)
    if (/^([-*_]\s*){3,}$/.test(trimmed)) {
      pushBlankIfNeeded()
      continue
    }

    // Headings (#, ##, ### ...)
    const headingMatch = trimmed.match(/^(#{1,6})\s+(.+)$/)
    if (headingMatch) {
      const level = headingMatch[1].length
      const headingText = stripInlineMarkdownSymbols(headingMatch[2]).trim()
      if (headingText) {
        pushBlankIfNeeded()
        if (level === 1) {
          out.push(`【${headingText}】`)
        } else if (level === 2) {
          out.push(`▌${headingText}`)
        } else {
          out.push(`▸ ${headingText}`)
        }
        out.push('')
      }
      continue
    }

    // Blockquote lines (> ...)
    if (/^>/.test(trimmed)) {
      const body = stripInlineMarkdownSymbols(trimmed.replace(/^(?:>\s*)+/, '')).trim()
      if (body) out.push(body)
      continue
    }

    // Checkbox list items (- [ ] / - [x])
    const checkMatch = raw.match(/^(\s*)[-*+]\s+\[([ xX])\]\s+(.+)$/)
    if (checkMatch) {
      const indent = checkMatch[1].length >= 2 ? '  ' : ''
      const mark = checkMatch[2].toLowerCase() === 'x' ? '☑' : '☐'
      const body = stripInlineMarkdownSymbols(checkMatch[3]).trim()
      if (body) out.push(`${indent}${mark} ${body}`)
      continue
    }

    // Unordered bullets (- / * / + / •)
    const bulletMatch = raw.match(/^(\s*)[-*+•]\s+(.+)$/)
    if (bulletMatch) {
      const indent = bulletMatch[1].length >= 2 ? '  ' : ''
      const body = stripInlineMarkdownSymbols(bulletMatch[2]).trim()
      if (body) out.push(`${indent}• ${body}`)
      continue
    }

    // Ordered lists (1. / 1) / 1、)
    const numMatch = raw.match(/^(\s*)(\d+)[.)、]\s+(.+)$/)
    if (numMatch) {
      const indent = numMatch[1].length >= 2 ? '  ' : ''
      const body = stripInlineMarkdownSymbols(numMatch[3]).trim()
      if (body) out.push(`${indent}${numMatch[2]}. ${body}`)
      continue
    }

    // Regular paragraph line
    const cleaned = stripInlineMarkdownSymbols(trimmed).trim()
    if (cleaned) out.push(cleaned)
  }

  // Collapse trailing/leading blank lines and ensure max 1 blank line between blocks
  const collapsed: string[] = []
  for (const line of out) {
    if (line === '') {
      if (collapsed.length === 0 || collapsed[collapsed.length - 1] === '') continue
      collapsed.push('')
    } else {
      collapsed.push(line)
    }
  }
  while (collapsed.length > 0 && collapsed[collapsed.length - 1] === '') collapsed.pop()

  const formatted = collapsed.join('\n')
  return {
    formatted,
    changed: formatted !== rawText
  }
}

function normalizeDedupeKey(text: string): string {
  return text.toLowerCase().replace(/[\s，。；：、,.!！?？]+/g, '')
}

function cleanTodoText(raw: string): string {
  let s = stripInlineMarkdownSymbols(raw).trim()
  // Trim stray leading/trailing colons or dashes
  s = s.replace(/^[:：\-–—]+\s*/, '').replace(/\s*[:：]+$/, '').trim()
  if (s.length > 120) s = `${s.slice(0, 118).trim()}…`
  return s
}

const ACTIONABLE_HEADING_RE = /^(?:收尾轮|阶段|步骤|任务|里程碑|专项|目标|待办|事项|TODO|Phase|Step|Sprint|Baton)\b/i

/**
 * Extracts actionable todo candidates from prose using deterministic local rules:
 * - scope = 'core': unchecked checkboxes, numbered task items (1. / 2) / 一、), and task/milestone headings
 * - scope = 'all': all 'core' items PLUS ordinary bullet list items (- / * / •)
 * Deduplicates both within extracted results and against existing right-rail todos.
 */
export function extractTodoCandidates(
  rawText: string,
  existingTodos: readonly { text: string }[] = [],
  scope: TodoExtractScope = 'core'
): TodoCandidate[] {
  if (!rawText || !rawText.trim()) return []

  const existingKeys = new Set(existingTodos.map(t => normalizeDedupeKey(t.text)).filter(Boolean))
  const seenKeys = new Set<string>()
  const results: TodoCandidate[] = []

  const addCandidate = (raw: string, kind: TodoCandidate['kind']) => {
    const text = cleanTodoText(raw)
    if (text.length < 2) return
    const key = normalizeDedupeKey(text)
    if (!key || seenKeys.has(key)) return
    seenKeys.add(key)
    results.push({
      key,
      text,
      kind,
      alreadyExists: existingKeys.has(key)
    })
  }

  for (const rawLine of rawText.split(/\r?\n/)) {
    const trimmed = rawLine.trim()
    if (!trimmed) continue
    if (/^([-*_]\s*){3,}$/.test(trimmed)) continue
    // Skip pure explanatory blockquote lines like "> **定位**：..."
    if (/^>/.test(trimmed)) continue

    // 1) Unchecked checkbox: - [ ] xxx or ☐ xxx (skip checked - [x] / ☑)
    const uncheckedMatch = trimmed.match(/^(?:[-*+]\s+\[\s\]|☐)\s+(.+)$/)
    if (uncheckedMatch) {
      addCandidate(uncheckedMatch[1], 'checkbox')
      continue
    }
    if (/^(?:[-*+]\s+\[[xX]\]|☑)\s+/.test(trimmed)) {
      continue
    }

    // 2) Numbered task items: "1. **xxx**", "2) xxx", "（1）xxx", "一、xxx"
    const numberedMatch = trimmed.match(/^(?:\d+[.)、]|[（(]\d+[)）]|[一二三四五六七八九十]+、)\s*(.+)$/)
    if (numberedMatch) {
      addCandidate(numberedMatch[1], 'numbered')
      continue
    }

    // 3) Actionable milestone / round headings: "### 收尾轮 1：xxx", "▸ 收尾轮 1：xxx", "## 专项 2：xxx"
    const headingMatch = trimmed.match(/^(?:#{2,6}|[▌▸])\s*(.+)$/)
    if (headingMatch) {
      const candidate = stripInlineMarkdownSymbols(headingMatch[1]).trim()
      if (ACTIONABLE_HEADING_RE.test(candidate) || /轮\s*\d|阶段\s*\d|专项/.test(candidate)) {
        addCandidate(candidate, 'heading')
      }
      continue
    }

    // 4) Ordinary bullet list items (included only when scope === 'all')
    if (scope === 'all') {
      const bulletMatch = trimmed.match(/^[-*+•]\s+(.+)$/)
      if (bulletMatch) {
        addCandidate(bulletMatch[1], 'bullet')
      }
    }
  }

  return results
}
