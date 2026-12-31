import { startupIdle } from '../../utils/startupIdle.ts'

// The host validates viewport, palette and rendered pixels before acknowledging.
export async function revealWorkbench(ready: () => Promise<unknown>) {
  if (window.chrome?.webview) await ready().catch(() => undefined)
  startupIdle.reveal()
}
