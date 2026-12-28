export const ASSET_NOTES_STORAGE_KEY = 'ir-studio-asset-notes-v1'

const NOTE_LIMIT = 8000
type AssetNotes = Record<string, string>

export function sanitizeAssetNotes(raw: unknown): AssetNotes {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  return Object.fromEntries(Object.entries(raw)
    .filter(([id, value]) => /^[1-9]\d*$/.test(id) && typeof value === 'string')
    .map(([id, value]) => [id, (value as string).slice(0, NOTE_LIMIT)]))
}

export function readAssetNote(notes: AssetNotes, asset: { id: number; note?: string | null }): string {
  return notes[String(asset.id)] ?? asset.note ?? ''
}

export function updateAssetNote(notes: AssetNotes, assetId: number, text: string): AssetNotes {
  const key = String(assetId)
  const clipped = text.slice(0, NOTE_LIMIT)
  // Keep an explicit empty override so a cleared note does not reveal an older database note.
  return notes[key] === clipped ? notes : { ...notes, [key]: clipped }
}
