import App from './App'
import { WidgetSheet } from './widgets/WidgetSheet'
import CutLibraryPicker from './components/canvas/CutLibraryPicker'
import { installEditorShortcuts } from './utils/editorShortcuts'
import { mount } from './mount'

const sheet = location.pathname === '/widget-sheet.html'
const picker = window.__IR_WINDOW_MODE__ === 'cut-library'
if (!sheet && !picker) installEditorShortcuts()
mount(sheet ? <WidgetSheet/> : picker ? <CutLibraryPicker/> : <App/>)
