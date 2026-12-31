import releaseUpdates from './releaseUpdates.ts'
import dedupe from './dedupe.ts'
import radial from './radial.ts'
import studioOptions from './studioOptions.ts'
import extraViewer from './extraViewer.ts'
import extraInterface from './extraInterface.ts'
import extraCut from './extraCut.ts'
import { createCatalog } from '../catalog.ts'
import addAssets from './addAssets.ts'
import app from './app.ts'
import assistant from './assistant.ts'
import books from './books.ts'
import creative from './creative.ts'
import cut from './cut.ts'
import gallery from './gallery.ts'
import legacy from './legacy.ts'
import manual from './manual.ts'
import music from './music.ts'
import notes from './notes.ts'
import prism from './prism.ts'
import shared from './shared.ts'
import sync from './sync.ts'
import viewer from './viewer.ts'
import widgets from './widgets.ts'

// Each phrase has one owner. Shared phrases and indirect legacy lookups
// remain available through the same flat, synchronous lookup used by tr().
export const traditionalCatalogs = {
  releaseUpdates, dedupe, radial, studioOptions, extraCut, extraInterface, extraViewer, addAssets, app, assistant, books, creative, cut, gallery, legacy, manual, music, notes,
  prism, shared, sync, viewer, widgets,
} as const

export const getTraditionalCatalog = createCatalog(traditionalCatalogs)
