import { useEffect, type ReactNode } from 'react'
import { X } from 'lucide-react'

interface ModalProps {
  title: string
  icon?: ReactNode
  onClose?: () => void
  children: ReactNode
  footer?: ReactNode
  width?: string
}

export function Modal({ title, icon, onClose, children, footer, width = 'max-w-md' }: ModalProps) {
  useEffect(() => {
    if (!onClose) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
      <div role="dialog" aria-modal="true" className={`w-full ${width} rounded-xl border border-panel-600 bg-panel-800 shadow-2xl`}>
        <div className="flex items-center justify-between border-b border-panel-600 px-5 py-4">
          <div className="flex items-center gap-2 text-base font-semibold">
            {icon}
            {title}
          </div>
          {onClose && (
            <button type="button" onClick={onClose} className="rounded p-1 text-slate-400 hover:bg-panel-700 hover:text-white" aria-label="Cerrar">
              <X size={18} />
            </button>
          )}
        </div>
        <div className="px-5 py-4">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-panel-600 px-5 py-3">{footer}</div>}
      </div>
    </div>
  )
}
