import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import {
  isHdPreviewUrl,
  isViewportThumbnail,
  loadViewportThumbnail,
  viewportThumbnailIdentity,
  type ViewportThumbnailHandle,
  type ViewportTier
} from '../../utils/viewportThumbnails'
import { rememberRenderedCardThumb } from '../../utils/inspectorInstant'

type Props = Omit<ComponentProps<'img'>, 'src' | 'onError' | 'loading' | 'decoding'> & {
  src: string
  identityKey?: string
  fallback?: ReactNode
  viewportTier?: ViewportTier
  onReady?: (url: string) => void
  onUnavailable?: () => void
}

type Frame = { slot: 0 | 1; source: string; upgraded: boolean; hd: boolean }

export function RetryThumbnail(props: Props) {
  const { identityKey, ...rest } = props
  return <ThumbnailRequest key={identityKey ?? viewportThumbnailIdentity(props.src)} {...rest} />
}

function ThumbnailRequest({ src, fallback, viewportTier, onReady, onUnavailable, ...imageProps }: Omit<Props, 'identityKey'>) {
  const readyCb = useRef(onReady)
  readyCb.current = onReady
  const unavailable = useRef(onUnavailable)
  unavailable.current = onUnavailable
  const tierRef = useRef(viewportTier)
  tierRef.current = viewportTier
  const handleRef = useRef<ViewportThumbnailHandle | null>(null)
  const first = useRef<HTMLImageElement>(null)
  const second = useRef<HTMLImageElement>(null)
  const shown = useRef<Frame | null>(null)
  const [displayed, setDisplayed] = useState<Frame | null>(null)
  const upgradeable = useMemo(() => isViewportThumbnail(src) || isHdPreviewUrl(src), [src])

  useLayoutEffect(() => {
    if (displayed) (displayed.slot === 0 ? second : first).current?.removeAttribute('src')
  }, [displayed])

  useEffect(() => {
    if (shown.current?.source === src) return
    const slot: 0 | 1 = shown.current?.slot === 0 ? 1 : 0
    const image = (slot === 0 ? first : second).current
    if (!image) return
    const isUpgrade = shown.current !== null
    const effectiveTier = tierRef.current ?? (isUpgrade && isHdPreviewUrl(src) ? 'visible' : undefined)
    const stop = loadViewportThumbnail(image, src, url => {
      const frame: Frame = { slot, source: src, upgraded: isUpgrade, hd: isHdPreviewUrl(src) }
      shown.current = frame
      setDisplayed(frame)
      rememberRenderedCardThumb(src, url)
      readyCb.current?.(url)
    }, isUpgrade, () => {
      // Never drop back to the grey placeholder if a decoded frame is already displayed.
      if (!shown.current) unavailable.current?.()
    }, effectiveTier)
    handleRef.current = stop
    return () => {
      if (handleRef.current === stop) handleRef.current = null
      stop(shown.current?.slot === slot && shown.current?.source === src)
    }
  }, [src])

  useEffect(() => {
    handleRef.current?.setTier(viewportTier)
  }, [viewportTier])

  const hasDualSlots = upgradeable || shown.current !== null

  return <>
    {!displayed && fallback}
    {(hasDualSlots ? [0, 1] : [0]).map(slot => {
      const visible = displayed?.slot === slot
      return <img key={slot} {...imageProps} ref={slot === 0 ? first : second} decoding="async"
        alt={slot === 0 || visible ? imageProps.alt : ''}
        aria-hidden={!visible || undefined} data-thumb-ready={visible ? '1' : '0'}
        data-thumb-upgrade={visible && displayed?.upgraded ? '1' : undefined}
        data-thumb-hd={visible && displayed?.hd ? '1' : undefined}
        style={{ ...imageProps.style, visibility: visible ? undefined : 'hidden' }} />
    })}
  </>
}
