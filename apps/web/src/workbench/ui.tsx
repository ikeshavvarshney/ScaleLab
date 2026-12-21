import { useEffect, useRef } from 'react'
import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { X } from 'lucide-react'
import { Button } from '../components/ui/button'
export { Button } from '../components/ui/button'

export function IconButton({
  label,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <Button {...props} variant="icon" title={label} aria-label={label}>
      {children}
    </Button>
  )
}

export function Modal({
  title,
  children,
  onClose,
}: {
  title: string
  children: ReactNode
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current
    if (element && !element.open) element.showModal()
    return () => element?.close()
  }, [])
  return (
    <dialog
      ref={dialog}
      className="dialog"
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
    >
      <header>
        <h2>{title}</h2>
        <IconButton label="Close dialog" onClick={onClose}>
          <X size={17} />
        </IconButton>
      </header>
      <div className="dialog-content">{children}</div>
    </dialog>
  )
}

export const number = new Intl.NumberFormat('en', { maximumFractionDigits: 1 })
export const integer = new Intl.NumberFormat('en', { maximumFractionDigits: 0 })
export const milliseconds = (value: number) => `${number.format(value)} ms`
export const seconds = (value: number) => `${(value / 1000).toFixed(2)}s`
export const percent = (value: number) => `${number.format(value * 100)}%`

export function downloadJson(value: unknown, filename: string) {
  const blob = new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
