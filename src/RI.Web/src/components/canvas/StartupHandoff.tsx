// The host validates viewport, palette and rendered pixels before acknowledging.
export async function revealWorkbench(ready: () => Promise<unknown>) {
  if (!window.chrome?.webview) return
  await ready().catch(() => undefined)
}
