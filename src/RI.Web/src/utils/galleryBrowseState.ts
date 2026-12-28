import type { Asset } from '../types'

type Dimensions = { w: number; h: number }
type LayoutDimensions = Pick<Asset, 'width' | 'height'>
export type GalleryTimePatch = Pick<Asset, 'id' | 'modifiedAt' | 'sizeBytes' | 'captureSortAt' | 'exifTakenAt'>

export function sameAssetRevision(a: GalleryTimePatch, b: GalleryTimePatch) {
  return a.modifiedAt === b.modifiedAt && a.sizeBytes === b.sizeBytes
}

export function pinGalleryTimes(assets: Asset[], calibrated: Map<number, GalleryTimePatch>, pinned: Map<number, GalleryTimePatch>) {
  return assets.map(asset => {
    let times = pinned.get(asset.id)
    if (!times || !sameAssetRevision(asset, times)) {
      const patch = calibrated.get(asset.id)
      times = patch && sameAssetRevision(asset, patch) ? patch : asset
      pinned.set(asset.id, times)
    }
    if (times.captureSortAt === asset.captureSortAt && times.exifTakenAt === asset.exifTakenAt) return asset
    return { ...asset, captureSortAt: times.captureSortAt, exifTakenAt: times.exifTakenAt }
  })
}

export function pinLayoutAssets(assets: Asset[], measured: Record<string, Dimensions>, pinned: Map<number, LayoutDimensions>) {
  return assets.map(asset => {
    let dimensions = pinned.get(asset.id)
    if (!dimensions) {
      const live = measured[String(asset.id)]
      dimensions = { width: asset.width || live?.w, height: asset.height || live?.h }
      pinned.set(asset.id, dimensions)
    }
    if (asset.width === dimensions.width && asset.height === dimensions.height) return asset
    return { ...asset, ...dimensions }
  })
}
