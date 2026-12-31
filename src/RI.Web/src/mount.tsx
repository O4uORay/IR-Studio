import { bootEditorTone } from './themes/editorBoot'
import { displayMode, resolveTone } from './themes/appearance'
import React from 'react'
import ReactDOM from 'react-dom/client'
import { applyAccentThemeToRoot, isDefaultAccentTheme, readCachedAccentTheme } from './utils/accentTheme'
import {
  applyThemeDecorToRoot, readCachedThemeDecor,
  applyGeminiSkinToRoot,
  applyMellowSurfaceToRoot,
  getGeminiSkinMeta,
  readCachedGeminiSkin,
  sanitizeGeminiSkin,
  readCachedMellowConfig
} from './themes/geminiSkins'
import './styles.css'
import { connectSurfaceActivity } from './utils/surfaceActivity.ts'
import './styles/prismExperience.css'
import { registerInterfaceFonts } from './utils/interfaceFonts'
import { operations } from './utils/operationFeedback'
import { tr, useInterfaceLanguage } from './utils/uiLanguage'

connectSurfaceActivity()
registerInterfaceFonts()

function OperationNotice() {
  useInterfaceLanguage()
  const active = React.useSyncExternalStore(operations.subscribe, operations.read)
  return active && <div className="ir-task-notice" role={active.failed ? 'alert' : 'status'}>{tr(active.label)}</div>
}

const root = document.documentElement.dataset
const initialSkin = root.skin ? sanitizeGeminiSkin(root.skin) : readCachedGeminiSkin()
applyGeminiSkinToRoot(initialSkin)
applyThemeDecorToRoot(readCachedThemeDecor())
const initialSkinMeta = getGeminiSkinMeta(initialSkin)
const applicationTheme = resolveTone(displayMode(root.mode ?? root.theme), initialSkinMeta.polarity,
  window.matchMedia('(prefers-color-scheme: dark)').matches)
const initialTheme = bootEditorTone(applicationTheme)
document.documentElement.dataset.theme = initialTheme
applyMellowSurfaceToRoot(readCachedMellowConfig(), initialTheme)
const cachedAccent = readCachedAccentTheme()
const initialAccent = initialSkin === 'mellow' && isDefaultAccentTheme(cachedAccent)
  ? (initialTheme === 'dark' && initialSkinMeta.recommendedDarkAccent ? initialSkinMeta.recommendedDarkAccent : initialSkinMeta.recommendedAccent)
  : cachedAccent
applyAccentThemeToRoot(initialAccent, initialTheme)


export function mount(screen:React.ReactNode){
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      {screen}
      <OperationNotice/>
    </React.StrictMode>
  )
}
