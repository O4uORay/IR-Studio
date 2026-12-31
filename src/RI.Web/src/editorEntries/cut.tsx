import VideoStudio from '../components/canvas/VideoStudio'
import { installEditorShortcuts } from '../utils/editorShortcuts'
import { mount } from '../mount'

installEditorShortcuts()
mount(<VideoStudio standalone/>)
