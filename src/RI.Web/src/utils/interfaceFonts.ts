import {builtins,resolveBundledFamily} from './fontRender'

export function registerInterfaceFonts() {
  const root = document.documentElement
  if (location.origin === 'https://ir-app.local') {
    for (const {family:name,file} of builtins) {
      const weight='250 900'
      document.fonts.add(new FontFace(name, 'url("/fonts/' + file + '")', { weight, display: 'swap' }))
    }
  }
  // Standalone Prism and the media viewers don't mount App.
  root.style.setProperty('--font-ui', '"Source Han Sans VF", "Microsoft YaHei UI", sans-serif')
  if (!window.__IR_WINDOW_MODE__) return
  const inherit = () => {
    try {
      const pref = JSON.parse(localStorage.getItem('ir-studio-typography-v1') || 'null')
      if (!pref) return
      if (pref.preset === 'system' && pref.systemFont) {
        root.style.setProperty('--font-ui', JSON.stringify(resolveBundledFamily(pref.systemFont)) + ', "Microsoft YaHei UI", sans-serif')
      } else root.style.removeProperty('--font-ui')
      if (pref.fontSize >= 10 && pref.fontSize <= 32) root.style.setProperty('--text-base', pref.fontSize + 'px')
    } catch { /* No saved preferences in a new profile. */ }
  }
  inherit()
  window.addEventListener('storage', e => { if (e.key === 'ir-studio-typography-v1') inherit() })
}
