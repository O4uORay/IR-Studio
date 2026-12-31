import App from './App'
import ImageEditor from './components/canvas/ImageEditor'
import {WidgetSheet} from './widgets/WidgetSheet'
import { StandaloneViewerApp } from './components/StandaloneViewerApp'
import CutLibraryPicker from './components/canvas/CutLibraryPicker'
import VideoStudio from './components/canvas/VideoStudio'
import { StandalonePrismApp } from './components/StandalonePrismApp'
import { installEditorShortcuts } from './utils/editorShortcuts'
import { mount } from './mount'

const sheet=location.pathname==='/widget-sheet.html'
const windowMode = window.__IR_WINDOW_MODE__
const isStandaloneViewer = windowMode === 'viewer'
const isStandalonePrism = windowMode === 'prism'

// Install once outside React's strict-mode lifecycle. The capture listener
// must run before scoped editor and gallery listeners, including key releases.
if(!sheet&&!isStandaloneViewer&&windowMode!=='cut-library')installEditorShortcuts()

mount(sheet?<WidgetSheet/>:windowMode === 'cut-library' ? <CutLibraryPicker/> : windowMode === 'cut' ?
  <VideoStudio standalone /> : isStandalonePrism ? <StandalonePrismApp /> : isStandaloneViewer ? <StandaloneViewerApp /> : <App ImageEditor={ImageEditor} VideoStudio={VideoStudio} />)
