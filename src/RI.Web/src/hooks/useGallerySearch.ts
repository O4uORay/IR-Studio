import { useEffect, useMemo, useState } from 'react'
import { searchAssets } from '../bridge'
import { matchImages, type ImageCharacters } from '../utils/imageCharacters'

export function useGallerySearch(text: string, people: ImageCharacters, assets: readonly unknown[], tagRevision: number) {
  const query = text.trim()
  // A snapshot can change tags or metadata even if the visible paths stayed the same.
  // Keep a lightweight identity so an old result cannot retain the previous library.
  const request = useMemo(() => ({ query, people }), [query, people, assets, tagRevision])
  const [result, setResult] = useState<{ request: typeof request; ids: Set<number> } | null>(null)
  useEffect(() => {
    if (!request.query) {
      setResult(null)
      return
    }
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      void matchImages(request.query, request.people, searchAssets, controller.signal)
        .then(ids => { if (!controller.signal.aborted) setResult({ request, ids }) })
        .catch(() => { if (!controller.signal.aborted) setResult(null) })
    }, 180)
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [request])
  // Until the current full-field search resolves, use the existing filename/path filter.
  return result?.request === request ? result.ids : null
}
