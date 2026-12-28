import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { createBackdropDismissal } from '../src/utils/backdropDismissal.ts'

const shade = {}
const input = {}
const gesture = (target, button = 0) => ({ currentTarget: shade, target, button })

test('dragging a text selection from inside the dialog across the backdrop cannot dismiss it', () => {
  let closed = 0
  const handlers = createBackdropDismissal(() => closed++)
  handlers.onPointerDownCapture(gesture(input))
  handlers.onClick(gesture(shade))
  assert.equal(closed, 0)

  handlers.onPointerDownCapture(gesture(shade))
  handlers.onClick(gesture(shade))
  assert.equal(closed, 1)
})

test('secondary buttons, cancelled pointers and clicks with no new backdrop press cannot dismiss', () => {
  const handlers = createBackdropDismissal(() => assert.fail('closed unexpectedly'))
  handlers.onPointerDownCapture(gesture(shade, 2))
  handlers.onClick(gesture(shade))
  handlers.onPointerDownCapture(gesture(shade))
  handlers.onPointerCancelCapture()
  handlers.onClick(gesture(shade))
  handlers.onPointerDownCapture(gesture(shade))
  handlers.onClick(gesture(input))
  handlers.onClick(gesture(shade))
  handlers.onPointerDownCapture(gesture(shade))
  handlers.onPointerUpCapture(gesture(input))
  handlers.onClick(gesture(shade))
})

test('dialog footers keep button labels intact while letting the action row wrap', () => {
  const style = name => readFileSync(new URL('../src/styles/' + name, import.meta.url), 'utf8')
  const rule = (css, selector) => css.slice(css.indexOf(selector + ' {') + selector.length + 2).split('}')[0]
  for (const [css, selector] of [[style('canvas-studio.css'), '.cs-modal-actions button'],
    [style('vinyl-music-stage.css'), '.cs-vms-translation-footer button']]) {
    assert.match(rule(css, selector), /white-space:\s*nowrap/)
    assert.match(rule(css, selector), /flex-shrink:\s*0/)
  }
})
