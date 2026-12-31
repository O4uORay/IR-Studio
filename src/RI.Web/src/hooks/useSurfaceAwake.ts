import { useSyncExternalStore } from 'react'
import { onSurfaceChange, surfaceAwake } from '../utils/surfaceActivity.ts'

export function useSurfaceAwake() {
  return useSyncExternalStore(onSurfaceChange, surfaceAwake)
}
