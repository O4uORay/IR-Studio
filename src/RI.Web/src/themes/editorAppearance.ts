import type { Tone } from './appearance.ts'

export const editorModes = ['follow', 'light', 'dark'] as const
export type EditorMode = typeof editorModes[number]
export type EditorKind = 'prism' | 'cut'
export type EditorPreferences = Partial<Record<EditorKind, EditorMode>>

export function isEditorMode(value: unknown): value is EditorMode {
  return value === 'follow' || value === 'light' || value === 'dark'
}

// Existing Prism users can have an explicit neutral tone stored by v1.2.1.
// Never copy it to Cut. An explicit follow supersedes the legacy preference.
export function editorMode(editor: EditorKind, saved: unknown, legacy?: unknown): EditorMode {
  if (isEditorMode(saved)) return saved
  if (editor === 'prism' && (legacy === 'dark' || legacy === 'light')) return legacy
  return 'dark'
}

export function editorTone(mode: EditorMode, application: Tone): Tone {
  return mode === 'follow' ? application : mode
}
