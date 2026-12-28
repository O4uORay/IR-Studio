type BackdropEvent = { target: EventTarget | null; currentTarget: EventTarget; button: number }

export function createBackdropDismissal(onDismiss: () => void) {
  let pressedBackdrop = false
  return {
    onPointerDownCapture(event: BackdropEvent) {
      pressedBackdrop = event.button === 0 && event.target === event.currentTarget
    },
    onPointerUpCapture(event: BackdropEvent) {
      if (event.target !== event.currentTarget) pressedBackdrop = false
    },
    onPointerCancelCapture() {
      pressedBackdrop = false
    },
    onClick(event: BackdropEvent) {
      const dismiss = pressedBackdrop && event.button === 0 && event.target === event.currentTarget
      pressedBackdrop = false
      if (dismiss) onDismiss()
    }
  }
}
