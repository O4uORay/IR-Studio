import test from 'node:test'
import assert from 'node:assert/strict'
import {
  assignHotkey, readHotkeySettings, hotkeyChord, matchesHotkey, isHotkeyEditingTarget,
  globalHotkeyBindings, restoreHotkey
} from '../src/utils/hotkeyRegistry.ts'

const press = (code, modifiers = {}) => ({ code, ctrlKey: false, altKey: false,
  shiftKey: false, metaKey: false, repeat: false, isComposing: false, ...modifiers })

test('recording creates a portable chord and rejects modifier-only keys', () => {
  assert.equal(hotkeyChord(press('KeyP', { ctrlKey: true, altKey: true })), 'Ctrl+Alt+KeyP')
  assert.equal(hotkeyChord(press('ControlLeft', { ctrlKey: true })), null)
  assert.equal(hotkeyChord(press('KeyX', { isComposing: true })), null)
})

test('detects same-context and system conflicts, retains distinct viewer and library defaults', () => {
  const config = readHotkeySettings(null)
  assert.ok(matchesHotkey(config, 'openSelection', press('Space')))
  assert.ok(matchesHotkey(config, 'playPause', press('Space')))
  const collision = assignHotkey(config, 'screenshot', 'KeyZ')
  assert.equal(collision.conflict, 'speedReset')
  assert.equal(collision.settings, config)
  assert.equal(assignHotkey(config, 'global.next', 'Ctrl+KeyK').conflict, 'search')
  assert.equal(assignHotkey(config, 'global.next', 'KeyK').invalid, true)
})

test('explicit unbinding and remapping round-trip and individual reset restores aliases', () => {
  let config = assignHotkey(readHotkeySettings(null), 'episodePrevious', null).settings
  config = assignHotkey(config, 'global.playPause', 'Ctrl+Alt+KeyP').settings
  config = assignHotkey(config, 'screenshot', 'Alt+KeyQ').settings
  config = readHotkeySettings(JSON.parse(JSON.stringify(config)))
  assert.equal(matchesHotkey(config, 'episodePrevious', press('BracketLeft')), false)
  assert.equal(matchesHotkey(config, 'screenshot', press('KeyS')), false)
  assert.equal(matchesHotkey(config, 'screenshot', press('KeyQ', { altKey: true })), true)
  assert.equal(globalHotkeyBindings(config)['global.playPause'], 'Ctrl+Alt+KeyP')
  assert.ok(matchesHotkey(restoreHotkey(config, 'episodePrevious').settings, 'episodePrevious', press('BracketLeft')))
})

test('native form and editable targets bypass hotkeys, including nested editable nodes', () => {
  for (const selector of ['input', 'textarea', 'select', '[contenteditable]:not([contenteditable="false"])', '[data-hotkey-recorder]']) {
    const target = { closest: query => query.includes(selector) ? target : null }
    assert.ok(isHotkeyEditingTarget(target))
  }
  assert.equal(isHotkeyEditingTarget({ closest: () => null }), false)
  assert.equal(isHotkeyEditingTarget(null), false)
})
