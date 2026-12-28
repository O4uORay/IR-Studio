function normalizeViewPath(path: string): string {
  const normalized = path.replace(/\\/g, '/').replace(/\/+$/, '')
  const windows =
    /^[a-z]:|^\/\//i.test(normalized) ||
    (typeof navigator !== 'undefined' && /windows/i.test(navigator.userAgent))
  return windows ? normalized.toLowerCase() : normalized
}

export type SnapshotState = 'loading' | 'ready' | 'error'

export function getStartupPhase(settingsReady: boolean, snapshot: SnapshotState): SnapshotState {
  return settingsReady ? snapshot : 'loading'
}

export interface SavedDateFilter {
  ym: string
  label: string
}

export interface SavedViewContext {
  section: string
  folderId?: number
  subfolderPath?: string
  customFilterId?: string
  categoryAlbumId?: string
  mediaFilters?: string[]
  aiOnly?: boolean
  dateFilter?: SavedDateFilter | null
  scrollTop?: number
}

export interface RestoreSnapshotContext {
  folders: ReadonlyArray<{ id: number; totalCount?: number }>
  subfolders: ReadonlyArray<{ workspaceNodeId: number; path: string; totalCount?: number }>
  customFilters: ReadonlyArray<{ id: string }>
  categoryAlbums?: ReadonlyArray<{ id: string; mediaType?: string; musicGroup?: string }>
  validSections: ReadonlySet<string>
  hiddenSections?: ReadonlySet<string>
}

export interface ResolvedViewContext {
  section: string
  folderId?: number
  subfolderPath?: string
  customFilterId?: string
  categoryAlbumId?: string
  mediaFilters: string[]
  aiOnly: boolean
  dateFilter: SavedDateFilter | null
  scrollTop: number
  fellBack: boolean
}

export function sanitizeSavedViewContext(
  raw: unknown,
  validSections: ReadonlySet<string>,
  validMediaFilters: ReadonlySet<string>
): SavedViewContext | null {
  if (!raw || typeof raw !== 'object') return null
  const rec = raw as Record<string, unknown>
  const sectionRaw = typeof rec.section === 'string' ? rec.section.toLowerCase() : 'all'
  const section = validSections.has(sectionRaw) ? sectionRaw : 'all'
  const folderId =
    typeof rec.folderId === 'number' && Number.isInteger(rec.folderId) && rec.folderId > 0
      ? rec.folderId
      : undefined
  const subfolderPath =
    folderId != null && typeof rec.subfolderPath === 'string' && rec.subfolderPath.trim().length > 0
      ? rec.subfolderPath
      : undefined
  const customFilterId =
    typeof rec.customFilterId === 'string' && rec.customFilterId.trim().length > 0
      ? rec.customFilterId
      : undefined
  const categoryAlbumId =
    typeof rec.categoryAlbumId === 'string' && rec.categoryAlbumId.trim().length > 0
      ? rec.categoryAlbumId
      : undefined
  const mediaFilters = Array.isArray(rec.mediaFilters)
    ? Array.from(
        new Set(
          rec.mediaFilters.filter(
            (item): item is string => typeof item === 'string' && validMediaFilters.has(item)
          )
        )
      )
    : []
  const aiOnly = rec.aiOnly === true
  let dateFilter: SavedDateFilter | null = null
  if (rec.dateFilter && typeof rec.dateFilter === 'object') {
    const df = rec.dateFilter as Record<string, unknown>
    if (
      typeof df.ym === 'string' &&
      /^\d{4}-\d{2}$/.test(df.ym) &&
      typeof df.label === 'string' &&
      df.label.trim().length > 0
    ) {
      dateFilter = { ym: df.ym, label: df.label }
    }
  }
  const scrollTopRaw = typeof rec.scrollTop === 'number' && Number.isFinite(rec.scrollTop) ? rec.scrollTop : 0
  const scrollTop = Math.max(0, Math.round(scrollTopRaw))

  return {
    section,
    folderId: customFilterId || categoryAlbumId ? undefined : folderId,
    subfolderPath: customFilterId || categoryAlbumId ? undefined : subfolderPath,
    customFilterId: categoryAlbumId ? undefined : customFilterId,
    ...(categoryAlbumId ? { categoryAlbumId } : {}),
    mediaFilters,
    aiOnly,
    dateFilter,
    scrollTop
  }
}

export function resolveRestoredViewContext(
  saved: SavedViewContext | null,
  ctx: RestoreSnapshotContext
): ResolvedViewContext {
  const defaultView = (fellBack: boolean): ResolvedViewContext => ({
    section: 'all',
    folderId: undefined,
    subfolderPath: undefined,
    customFilterId: undefined,
    mediaFilters: [],
    aiOnly: false,
    dateFilter: null,
    scrollTop: 0,
    fellBack
  })

  if (!saved) return defaultView(false)

  const mediaFilters = saved.mediaFilters ?? []
  const aiOnly = Boolean(saved.aiOnly)
  const dateFilter = saved.dateFilter ?? null
  const scrollTop = Math.max(0, Math.round(saved.scrollTop ?? 0))

  if (saved.categoryAlbumId) {
    const album = ctx.categoryAlbums?.find(item => item.id === saved.categoryAlbumId)
    if (!album) return defaultView(true)
    return {
      section: album.musicGroup ? 'music' : album.mediaType ?? 'all',
      folderId: undefined,
      subfolderPath: undefined,
      customFilterId: undefined,
      categoryAlbumId: saved.categoryAlbumId,
      mediaFilters,
      aiOnly,
      dateFilter,
      scrollTop,
      fellBack: false
    }
  }

  if (saved.customFilterId) {
    const exists = ctx.customFilters.some(f => f.id === saved.customFilterId)
    if (!exists) return defaultView(true)
    return {
      section: 'all',
      folderId: undefined,
      subfolderPath: undefined,
      customFilterId: saved.customFilterId,
      mediaFilters,
      aiOnly,
      dateFilter,
      scrollTop,
      fellBack: false
    }
  }

  if (saved.folderId != null) {
    const folder = ctx.folders.find(f => f.id === saved.folderId)
    if (!folder || (typeof folder.totalCount === 'number' && folder.totalCount <= 0)) {
      return defaultView(true)
    }
    if (saved.subfolderPath) {
      const targetNorm = normalizeViewPath(saved.subfolderPath)
      const sub = ctx.subfolders.find(
        s => s.workspaceNodeId === saved.folderId && normalizeViewPath(s.path) === targetNorm
      )
      if (!sub || (typeof sub.totalCount === 'number' && sub.totalCount <= 0)) {
        return {
          section: 'all',
          folderId: folder.id,
          subfolderPath: undefined,
          customFilterId: undefined,
          mediaFilters,
          aiOnly,
          dateFilter,
          scrollTop: 0,
          fellBack: true
        }
      }
      return {
        section: 'all',
        folderId: folder.id,
        subfolderPath: sub.path,
        customFilterId: undefined,
        mediaFilters,
        aiOnly,
        dateFilter,
        scrollTop,
        fellBack: false
      }
    }
    return {
      section: 'all',
      folderId: folder.id,
      subfolderPath: undefined,
      customFilterId: undefined,
      mediaFilters,
      aiOnly,
      dateFilter,
      scrollTop,
      fellBack: false
    }
  }

  const sectionValid =
    ctx.validSections.has(saved.section) &&
    !(ctx.hiddenSections && ctx.hiddenSections.has(saved.section))
  if (!sectionValid) return defaultView(true)

  return {
    section: saved.section,
    folderId: undefined,
    subfolderPath: undefined,
    customFilterId: undefined,
    mediaFilters,
    aiOnly,
    dateFilter,
    scrollTop,
    fellBack: false
  }
}
