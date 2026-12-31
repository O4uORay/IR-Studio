import { test } from 'node:test'
import assert from 'node:assert/strict'
import { editorMode, editorModes, editorTone } from '../src/themes/editorAppearance.ts'
import { bootEditorTone, readEditorMode, rememberEditorMode } from '../src/themes/editorBoot.ts'

test('a clean install starts with dark Cut and neutral dark Prism, regardless of the gallery', () => {
  for (const kind of ['prism', 'cut']) {
    for (const pref of [null, undefined, 0, {}, 'auto', 'system', '']) {
      assert.equal(editorMode(kind, pref), 'dark')
    }
    for (const value of editorModes) {
      assert.equal(editorMode(kind, value, 'light'), value)
    }
  }
})

test('a legacy Prism preference cannot leak into Cut or replace an explicit follow', () => {
  assert.equal(editorMode('prism', undefined, 'light'), 'light')
  assert.equal(editorMode('cut', undefined, 'light'), 'dark')
  assert.equal(editorMode('prism', 'follow', 'light'), 'follow')
  assert.equal(editorMode('prism', undefined, 'bad'), 'dark')
})

test('follows the resolved app theme only when requested', () => {
  for (const app of ['light', 'dark']) {
    assert.equal(editorTone('follow', app), app)
    for (const tone of ['light', 'dark']) assert.equal(editorTone(tone, app), tone)
  }
})

test('editor windows restore independent choices on first paint and picker uses the right owner', () => {
  const cache = new Map([['ir-prism-theme-v1','light']])
  globalThis.localStorage = {getItem: k => cache.get(k) ?? null, setItem: (k,v) => cache.set(k,v)}
  globalThis.document = { documentElement: { dataset: { skin: 'mellow' } } }
  globalThis.window = {}
  try {
    assert.equal(bootEditorTone('light'), 'light')
    assert.deepEqual(document.documentElement.dataset, { skin: 'mellow' })
    window.__IR_WINDOW_MODE__ = 'cut'
    assert.equal(bootEditorTone('light'), 'dark')
    assert.equal(document.documentElement.dataset.applicationTone,'light')
    window.__IR_WINDOW_MODE__ = 'prism'
    assert.equal(bootEditorTone('dark'), 'light')
    rememberEditorMode('prism','follow')
    rememberEditorMode('cut','light')
    assert.deepEqual(window.__IR_EDITOR_APPEARANCE__, { prism: 'follow', cut: 'light' })
    globalThis.window = { __IR_WINDOW_MODE__: 'cut-library' }
    assert.equal(bootEditorTone('dark'),'light')
    window.__IR_EDITOR_OWNER__ = 'prism'
    assert.equal(bootEditorTone('dark'),'dark')
    window.__IR_EDITOR_APPEARANCE__ = { cut:'dark' }
    assert.equal(readEditorMode('cut'),'dark')
    globalThis.localStorage = { getItem(){throw Error('storage blocked')}, setItem(){throw Error('storage blocked')} }
    rememberEditorMode('cut','follow')
    assert.equal(readEditorMode('cut'),'follow')
  } finally {
    delete globalThis.document
    delete globalThis.window
    delete globalThis.localStorage
  }
})
