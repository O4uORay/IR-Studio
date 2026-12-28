import type { MouseEventHandler } from 'react'
import { X } from 'lucide-react'

type CloseButtonProps = {
  label: string
  size?: 15 | 16
  disabled?: boolean
  onClick: MouseEventHandler<HTMLButtonElement>
}

export function CloseButton({ label, size = 15, disabled, onClick }: CloseButtonProps) {
  return (
    <button type="button" className="cs-icon-btn" data-close-button="" aria-label={label} data-tip={label}
      disabled={disabled} onClick={onClick}>
      <X aria-hidden="true" size={size} />
    </button>
  )
}
