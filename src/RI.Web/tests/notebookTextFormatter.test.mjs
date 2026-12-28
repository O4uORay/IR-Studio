import test from 'node:test'
import assert from 'node:assert/strict'
import {
  formatNotebookProse,
  extractTodoCandidates,
  stripMarkdownToPlainSummary
} from '../src/utils/notebookTextFormatter.ts'

const REAL_PLAN_MARKDOWN = `# IR Studio 未来功能规划

> **定位**：本地高密度素材库与沉浸式影音工作台

---

### 收尾轮 1：性能与交互打磨

1. **视频播放器 UI 全面重塑**
2. **3D 黑胶音乐台 UI 重塑与开关动效**
- [ ] 补齐全局热键配置中心（含 \`Space\` / \`S\` 冲突检测）
- [x] 已完成阶段 2 第三棒笔记本基础架构

---


- 优化 \`CanvasGallery.tsx\` 拖拽微手感
* 细化左右抽屉开关补间动画
`

test('formatNotebookProse strips Markdown clutter cleanly and supports deterministic undo', () => {
  const { formatted, changed } = formatNotebookProse(REAL_PLAN_MARKDOWN)
  assert.equal(changed, true)
  assert.equal(formatted.includes('**'), false, 'No bold asterisks remain')
  assert.equal(formatted.includes('`'), false, 'No inline code backticks remain')
  assert.equal(formatted.includes('---'), false, 'No redundant horizontal dividers remain')
  assert.equal(/(^|\n)>/.test(formatted), false, 'No raw blockquote > markers remain')
  assert.equal(/(^|\n)#/.test(formatted), false, 'No raw # heading hashes remain')
  assert.equal(formatted.includes('\n\n\n'), false, 'No more than one consecutive blank line')

  // Key human-readable structure preserved
  assert.ok(formatted.includes('【IR Studio 未来功能规划】'))
  assert.ok(formatted.includes('定位：本地高密度素材库与沉浸式影音工作台'))
  assert.ok(formatted.includes('1. 视频播放器 UI 全面重塑'))
  assert.ok(formatted.includes('2. 3D 黑胶音乐台 UI 重塑与开关动效'))
  assert.ok(formatted.includes('• 优化 CanvasGallery.tsx 拖拽微手感'))
  assert.ok(formatted.includes('• 细化左右抽屉开关补间动画'))

  // Idempotent on second run
  const second = formatNotebookProse(formatted)
  assert.equal(second.changed, false)
})

test('extractTodoCandidates separates core tasks vs all list items and deduplicates against existing todos', () => {
  const existing = [{ text: '视频播放器 UI 全面重塑' }]

  const core = extractTodoCandidates(REAL_PLAN_MARKDOWN, existing, 'core')
  const coreTexts = core.map(c => c.text)
  assert.ok(coreTexts.includes('收尾轮 1：性能与交互打磨'), 'Includes actionable milestone heading')
  assert.ok(coreTexts.includes('视频播放器 UI 全面重塑'), 'Includes numbered task 1')
  assert.ok(coreTexts.includes('3D 黑胶音乐台 UI 重塑与开关动效'), 'Includes numbered task 2')
  assert.ok(coreTexts.includes('补齐全局热键配置中心（含 Space / S 冲突检测）'), 'Includes unchecked checkbox')
  assert.equal(coreTexts.some(t => t.includes('已完成阶段 2')), false, 'Skips already checked [x] checkbox')
  assert.equal(coreTexts.some(t => t.includes('定位')), false, 'Skips blockquote explanatory note')
  assert.equal(coreTexts.some(t => t.includes('拖拽微手感')), false, 'Core mode excludes ordinary bullet descriptions')

  const dupItem = core.find(c => c.text === '视频播放器 UI 全面重塑')
  assert.equal(dupItem?.alreadyExists, true, 'Marks existing todo as alreadyExists')
  const freshItem = core.find(c => c.text === '3D 黑胶音乐台 UI 重塑与开关动效')
  assert.equal(freshItem?.alreadyExists, false)

  const all = extractTodoCandidates(REAL_PLAN_MARKDOWN, existing, 'all')
  const allTexts = all.map(c => c.text)
  assert.ok(allTexts.includes('优化 CanvasGallery.tsx 拖拽微手感'), 'All mode includes - bullets')
  assert.ok(allTexts.includes('细化左右抽屉开关补间动画'), 'All mode includes * bullets')
  assert.equal(all.every(c => !c.text.includes('**') && !c.text.includes('`')), true, 'Extracted todos are stripped of markdown symbols')
})

test('stripMarkdownToPlainSummary generates clean 2-line card preview without raw syntax', () => {
  const summary = stripMarkdownToPlainSummary(REAL_PLAN_MARKDOWN, 90)
  assert.ok(summary.length > 10 && summary.length <= 92)
  assert.equal(summary.includes('**'), false)
  assert.equal(summary.includes('#'), false)
  assert.equal(summary.includes('>'), false)
  assert.equal(summary.includes('---'), false)
})
