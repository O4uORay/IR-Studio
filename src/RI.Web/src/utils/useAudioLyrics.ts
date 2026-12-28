import { useCallback, useEffect, useRef, useState } from 'react'
import { cancelAudioLyrics, resolveAudioLyrics, saveAudioLyrics, type LyricsSearchKeywords, type ResolvedAudioLyrics } from '../bridge'

export type AudioLyricsView = Omit<ResolvedAudioLyrics, 'status'> & {
  assetId: number
  completedAt?: number
  status: ResolvedAudioLyrics['status'] | 'matching'
}

export function useAudioLyrics(assetId: number | undefined) {
  const [lyrics, setLyrics] = useState<AudioLyricsView>()
  const cancelLookup = useRef<(() => void) | null>(null)
  const [requestedRefresh, setRequestedRefresh] = useState<{ assetId: number; refresh: boolean; nonce: number; authorizeOnline?: boolean; keywords?: LyricsSearchKeywords }>()
  const refresh = useCallback((keywords?: LyricsSearchKeywords, authorizeOnline = false) => {
    if (assetId !== undefined) {
      setRequestedRefresh(prev => ({ assetId, refresh: true, keywords, authorizeOnline, nonce: (prev?.nonce ?? 0) + 1 }))
    }
  }, [assetId])

  const saveCustomLyrics = useCallback(async (text: string): Promise<boolean> => {
    if (assetId === undefined) return false
    const clean = text.trim()
    cancelLookup.current?.()
    const saved = await saveAudioLyrics(assetId, clean)
    if (clean) {
      setLyrics(previous => previous?.assetId === assetId
        ? { assetId, completedAt: Date.now(), status: 'local', text: saved?.text ?? clean }
        : previous)
    } else {
      setRequestedRefresh(prev => ({ assetId, refresh: false, nonce: (prev?.nonce ?? 0) + 1 }))
    }
    return true
  }, [assetId])

  const clearCustomLyrics = useCallback(async (fallbackOriginalText?: string): Promise<boolean> => {
    if (assetId === undefined) return false
    cancelLookup.current?.()
    const saved = await saveAudioLyrics(assetId, '')
    if (fallbackOriginalText !== undefined) {
      setLyrics(previous => previous?.assetId === assetId ? {
        assetId, status: fallbackOriginalText ? 'cached' : 'notFound', text: saved?.text || fallbackOriginalText
      } : previous)
    }
    setRequestedRefresh(prev => ({ assetId, refresh: false, nonce: (prev?.nonce ?? 0) + 1 }))
    return true
  }, [assetId])

  const manualRequest = requestedRefresh?.assetId === assetId ? requestedRefresh : undefined
  useEffect(() => {
    if (assetId === undefined) return
    const requestId = Array.from(crypto.getRandomValues(new Uint8Array(16)),
      byte => byte.toString(16).padStart(2, '0')).join('')
    let active = true
    let pending = true
    setLyrics(previous => ({
      assetId,
      status: 'matching',
      text: previous?.assetId === assetId ? previous.text : ''
    }))
    const cancel = () => {
      if (!active) return
      active = false
      if (pending) void cancelAudioLyrics(requestId).catch(() => {})
    }
    cancelLookup.current = cancel
    void resolveAudioLyrics(assetId, requestId, Boolean(manualRequest?.refresh), manualRequest?.keywords, manualRequest?.authorizeOnline === true)
      .then(resolved => {
        if (active) setLyrics({ assetId, completedAt: Date.now(), status: resolved.status, text: resolved.text })
      })
      .catch(() => {
        if (active) setLyrics(previous => ({ assetId, completedAt: Date.now(), status: 'offline', text: previous?.text ?? '' }))
      })
      .finally(() => { pending = false })

    return () => {
      cancel()
      if (cancelLookup.current === cancel) cancelLookup.current = null
    }
  }, [assetId, manualRequest])

  // Once the track changes, clear the previous refresh intent so revisits use the cache.
  useEffect(() => {
    if (requestedRefresh && requestedRefresh.assetId !== assetId) setRequestedRefresh(undefined)
  }, [assetId, requestedRefresh])

  return { lyrics, refresh, saveCustomLyrics, clearCustomLyrics }
}
