import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { getEnglishCatalog } from '../src/utils/i18n/en/index.ts'
import { uiLanguages } from '../src/utils/i18n/languages.ts'

const read = name => readFileSync(new URL('../src/' + name, import.meta.url), 'utf8')
const css = read('styles/photowall.css')
const studio = read('styles/canvas-studio.css')

function rule(selector) {
  const open = css.indexOf('\n' + selector + ' {')
  assert.notEqual(open, -1, selector)
  return css.slice(open, css.indexOf('}', open))
}

test('Wallpaper is visible behind the stage but never through the opaque card layers', () => {
  assert.match(rule('.ir-pw-root'), /background:\s*transparent/)
  assert.doesNotMatch(css,/\.ir-pw-scrim-veil/)
  assert.match(read('styles/photowall-header.css'), /radial-gradient/)
  assert.doesNotMatch(rule('.ir-pw-root .cs-wall-spotlight-shade'),/backdrop-filter/)
  assert.match(rule('.ir-pw-root .cs-wall-spotlight-card'),/background: transparent/)
  assert.match(rule('.ir-pw-media :is(img,video)'),/object-fit: cover/)
  assert.doesNotMatch(css, /url\(|\.ir-pw-(?:wallpaper|drawer|stats-pill|brand-pill)/)
  for (const name of ['stage', 'world', 'card', 'card-tilt', 'card-media', 'media']) {
    const layer = rule('.ir-pw-' + name)
    assert.match(layer, /opacity:\s*1;/)
    assert.doesNotMatch(layer, /mix-blend-mode|backdrop-filter/)
  }
  for (const name of ['card', 'card-tilt']) {
    assert.doesNotMatch(rule('.ir-pw-' + name), /overflow:\s*hidden/)
  }
  assert.match(rule('.ir-pw-card-media'), /overflow:\s*hidden/)
  assert.match(rule('.ir-pw-media'), /background:\s*#[a-f0-9]{6};/)
  for (const name of ['.ir-pw-media', '.ir-pw-root .cs-wall-spotlight-media']) {
    assert.match(rule(name + '.ir-pw-media--alpha'), /background-color:\s*#[a-f0-9]{6};/)
  }
  assert.match(rule('.ir-pw-shade'), /opacity:\s*var\(--pw-shade/)
})

test('The host retains its transport, resize handles and focus actions without the old fixed card geometry', () => {
  assert.doesNotMatch(studio, /^\.cs-wall-(?:card|stage|root|card-foot)\s*\{/m)
  for (const selector of ['.cs-wall-card-controls', '.cs-wall-scrub-zone', '.cs-media-dock',
    '.cs-wall-resize-handle']) {
    assert.ok(studio.includes(selector + ' {'), selector)
  }
  assert.match(css,/\.ir-pw-focus-bar \.cs-wall-spotlight-actions/)
  assert.match(rule('.ir-pw-card.has-media-controls .ir-pw-card-tilt'), /grid-template-rows:\s*minmax\(0, 1fr\) 24% 18%/)
  assert.match(rule('.ir-pw-card.has-media-controls .ir-pw-card-media'), /height:\s*100%/)
  assert.match(rule('.ir-pw-track-label'), /text-align:\s*center/)
  assert.match(rule('.ir-pw-root .ir-pw-dock'), /backdrop-filter:\s*blur/)
  assert.match(rule('.ir-pw-dock .cs-dock-progress-row'), /grid-area:\s*2\s*\/\s*1\s*\/\s*3\s*\/\s*-1/)
  assert.match(rule('.ir-pw-card-tilt > .cs-wall-card-controls'), /repeat\(4, minmax\(0,1fr\)\)/)
  assert.match(css, /prefers-reduced-motion:\s*reduce/)
  assert.match(css, /data-reduced-motion="true"/)
})

test('Wall hints and controls have matching offline labels in every registered locale', () => {
  const catalog = getEnglishCatalog()
  const drafts = JSON.parse(read('utils/i18n/photowall.pending.json'))
  assert.deepEqual(Object.keys(drafts), ['zh-Hant', 'ja'])
  const keys = Object.keys(drafts.ja)
  assert.deepEqual(Object.keys(drafts['zh-Hant']), keys)
  for (const key of ['3D 照片墙', '重置视角 (R)', '上一张', '下一张', '返回瀑布流', '退出特写 (Esc)']) {
    assert.ok(keys.includes(key), key)
  }
  for (const key of keys) {
    assert.ok(catalog[key]?.trim(), key)
    for (const [locale, messages] of Object.entries(drafts)) {
      assert.ok(messages[key].trim(), key)
      assert.equal(messages[key].split('{}').length, key.split('{}').length, locale + ' ' + key)
    }
  }
  assert.equal(Object.hasOwn(uiLanguages, 'ja'), true)
  assert.equal(Object.hasOwn(uiLanguages, 'zh-Hant'), true)
})
