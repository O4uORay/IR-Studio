import { Moon, Sun } from 'lucide-react'
import { editorModes } from '../../themes/editorAppearance'
import { tr } from '../../utils/uiLanguage'
import type { EditorTheme } from './useEditorTheme'
import './editorTheme.css'

export function EditorThemeChoices({ theme, dismiss }: { theme: EditorTheme; dismiss?: () => void }) {
  const labels = { follow: tr('跟随 IR Studio'), light: tr('浅色'), dark: tr('深色') }
  return (
    <fieldset className="ir-editor-tones" data-no-drag>
      <legend>{tr('界面外观')}</legend>
      {editorModes.map(mode =>
        <button type="button" key={mode} data-editor-theme-mode={mode}
          aria-pressed={theme.mode === mode}
          onClick={() => { theme.choose(mode); dismiss?.() }}>
          {labels[mode]}
        </button>
      )}
    </fieldset>
  )
}

export function EditorThemeToggle({ theme }: { theme: EditorTheme }) {
  const dark = theme.tone === 'dark'
  const next = dark ? tr('切换至浅色界面') : tr('切换至深色界面')
  const prism = theme.editor === 'prism'
  return (
    <button type="button" className={prism ? 'prism-tbtn is-icon' : undefined}
      data-editor-theme-toggle={theme.editor} data-prism-theme-toggle={prism || undefined}
      data-no-drag aria-label={next} title={next}
      onClick={() => theme.choose(dark ? 'light' : 'dark')}>
      {dark ? <Sun size={14}/> : <Moon size={14}/>}
    </button>
  )
}
