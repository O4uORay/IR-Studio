import { useLayoutEffect, useState } from 'react'
import { invoke, isDesktopHost, onPrismEvent } from '../../bridge'
import { editorWindow, readEditorMode, rememberEditorMode } from '../../themes/editorBoot'
import { editorTone, isEditorMode, type EditorKind, type EditorMode, type EditorPreferences } from '../../themes/editorAppearance'
import type { Tone } from '../../themes/appearance'

type ThemeMessage = { theme?: Tone; editorAppearanceV1?: EditorPreferences }

export function useEditorTheme(editor: EditorKind) {
  const standalone = editorWindow() === editor
  const root = document.documentElement
  const [mode, setMode] = useState(() => readEditorMode(editor))
  const [application, setApplication] = useState<Tone>(() =>
    (standalone ? root.dataset.applicationTone : root.dataset.theme) === 'dark' ? 'dark' : 'light')
  const tone = editorTone(mode, application)

  useLayoutEffect(() => {
    if (!standalone) {
      // In-page editors must never change the gallery's document theme.
      const observe = new MutationObserver(() => setApplication(root.dataset.theme === 'dark' ? 'dark' : 'light'))
      observe.observe(root, { attributes: true, attributeFilter: ['data-theme'] })
      return () => observe.disconnect()
    }

    return onPrismEvent((action, data) => {
      if (action !== 'appearanceChanged' || !data) return
      const { theme, editorAppearanceV1 } = data as ThemeMessage
      if (theme === 'light' || theme === 'dark') {
        root.dataset.applicationTone = theme
        setApplication(theme)
      }
      // A picker has no preference of its own. Only accept mode changes
      // there, so an older host notification cannot undo a newer local click.
      const choice = editorAppearanceV1?.[editor]
      if (window.__IR_WINDOW_MODE__ === 'cut-library' && isEditorMode(choice)) setMode(choice)
    })
  }, [editor, root, standalone])

  useLayoutEffect(() => {
    if (!standalone) return
    root.dataset.theme = tone
    if (isDesktopHost()) void invoke('syncEditorFrame', { theme: tone }).catch(() => {})
  }, [standalone, root, tone])

  function choose(next: EditorMode) {
    if (mode === next) return
    rememberEditorMode(editor, next)
    setMode(next)
    // Send immediately: the user may close the window before a debounced save.
    // invoke tracks failures in the shared operation notice.
    if (isDesktopHost()) void invoke('saveUiSettings', { editorAppearanceV1: { [editor]: next } })
      .catch(() => {})
  }

  return { editor, mode, tone, choose }
}

export type EditorTheme = ReturnType<typeof useEditorTheme>
