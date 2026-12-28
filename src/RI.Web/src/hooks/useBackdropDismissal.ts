import { useRef, useState } from 'react'
import { createBackdropDismissal } from '../utils/backdropDismissal'

export function useBackdropDismissal(onDismiss: () => void) {
  const dismiss = useRef(onDismiss)
  dismiss.current = onDismiss
  const [handlers] = useState(() => createBackdropDismissal(() => dismiss.current()))
  return handlers
}
