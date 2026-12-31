import { StandalonePrismApp } from '../components/StandalonePrismApp'
import { installEditorShortcuts } from '../utils/editorShortcuts'
import { mount } from '../mount'

installEditorShortcuts()
mount(<StandalonePrismApp/>)
