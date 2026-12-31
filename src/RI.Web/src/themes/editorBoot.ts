import { editorMode, editorTone, type EditorKind, type EditorMode, type EditorPreferences } from './editorAppearance.ts'
import type { Tone } from './appearance.ts'

declare global {
  interface Window {
    __IR_EDITOR_APPEARANCE__?: EditorPreferences
    __IR_EDITOR_OWNER__?: EditorKind
  }
}

export function editorWindow(): EditorKind | undefined {
  const kind = window.__IR_WINDOW_MODE__
  if (kind === 'cut-library') return window.__IR_EDITOR_OWNER__ ?? 'cut'
  return kind === 'prism' || kind === 'cut' ? kind : undefined
}

// One key per editor, so simultaneous writes cannot replace the other editor's mode.
// The host is authoritative. Web-only previews and older hosts use the local cache.
export function readEditorMode(editor: EditorKind): EditorMode {
  let saved = window.__IR_EDITOR_APPEARANCE__?.[editor]
  let legacy: string | null = null
  try {
    saved ??= JSON.parse(localStorage.getItem('ir-editor-tone-' + editor) ?? 'null')
    if (editor === 'prism') legacy = localStorage.getItem('ir-prism-theme-v1')
  } catch { /* Web storage can be unavailable in an embedded page. */ }
  return editorMode(editor, saved, legacy)
}

export function rememberEditorMode(editor: EditorKind, mode: EditorMode) {
  window.__IR_EDITOR_APPEARANCE__ = { ...window.__IR_EDITOR_APPEARANCE__, [editor]: mode }
  try { localStorage.setItem('ir-editor-tone-' + editor, JSON.stringify(mode)) } catch { /* persisted by host */ }
}

// Keep the source tone distinct from the editor override, including across
// Prism's welcome screen / canvas remount and in the shared library picker.
export function bootEditorTone(application: Tone): Tone {
  const editor = editorWindow()
  if (!editor) return application
  const root = document.documentElement.dataset
  root.applicationTone = application
  root.skin = 'classic'
  return editorTone(readEditorMode(editor), application)
}
