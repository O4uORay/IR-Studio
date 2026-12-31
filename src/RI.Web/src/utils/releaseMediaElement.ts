export function releaseMediaElement(media: HTMLMediaElement | null) {
  if (!media) return
  media.pause()
  media.removeAttribute('src')
  media.load()
}
