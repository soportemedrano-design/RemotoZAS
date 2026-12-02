import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Check, ChevronDown } from 'lucide-react'

export interface MenuItem {
  id: string
  label: string
  description?: string
  checked?: boolean
  disabled?: boolean
  /** Texto de ayuda cuando el elemento está desactivado. */
  title?: string
}

interface MenuProps {
  icon: ReactNode
  label: string
  title?: string
  items: MenuItem[]
  onSelect: (id: string) => void
  disabled?: boolean
  /** Encabezado opcional dentro del desplegable. */
  heading?: string
  footer?: ReactNode
}

/** Botón con menú desplegable para la barra flotante de la sesión. */
export function Menu({ icon, label, title, items, onSelect, disabled, heading, footer }: MenuProps) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent): void => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    return () => window.removeEventListener('mousedown', onDown)
  }, [open])

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        disabled={disabled}
        title={title}
        onClick={() => setOpen((o) => !o)}
        className="btn bg-panel-700 px-3 py-1.5 text-slate-300 hover:bg-panel-600"
      >
        {icon}
        <span className="hidden xl:inline">{label}</span>
        <ChevronDown size={14} />
      </button>
      {open && (
        <div data-menu className="absolute left-1/2 top-full z-20 mt-2 w-72 -translate-x-1/2 overflow-hidden rounded-lg border border-panel-600 bg-panel-800 py-1 shadow-2xl">
          {heading && <div className="px-3 py-1.5 text-xs uppercase tracking-wider text-slate-500">{heading}</div>}
          {items.map((item) => (
            <button
              type="button"
              key={item.id}
              disabled={item.disabled}
              title={item.title}
              onClick={() => {
                setOpen(false)
                onSelect(item.id)
              }}
              className="flex w-full items-start gap-2 px-3 py-2 text-left text-sm hover:bg-panel-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <span className="mt-0.5 w-4 shrink-0">{item.checked && <Check size={14} className="text-brand-400" />}</span>
              <span>
                <span className="block text-slate-100">{item.label}</span>
                {item.description && <span className="block text-xs text-slate-400">{item.description}</span>}
              </span>
            </button>
          ))}
          {footer && <div className="border-t border-panel-600 px-3 py-2 text-xs text-slate-400">{footer}</div>}
        </div>
      )}
    </div>
  )
}
