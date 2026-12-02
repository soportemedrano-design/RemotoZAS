import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react'
import type { Notice } from '../hooks/useNotices'

const STYLE = {
  info: { icon: Info, cls: 'border-sky-500/50 text-sky-200' },
  success: { icon: CheckCircle2, cls: 'border-emerald-500/50 text-emerald-200' },
  warning: { icon: AlertTriangle, cls: 'border-amber-500/50 text-amber-200' },
  error: { icon: XCircle, cls: 'border-red-500/50 text-red-200' }
} as const

export function Toasts({ notices, onDismiss }: { notices: Notice[]; onDismiss: (id: number) => void }) {
  return (
    <div className="pointer-events-none fixed bottom-4 right-4 z-[60] flex w-80 flex-col gap-2">
      {notices.map((n) => {
        const { icon: Icon, cls } = STYLE[n.kind]
        return (
          <div key={n.id} className={`pointer-events-auto flex items-start gap-2 rounded-lg border bg-panel-800/95 px-3 py-2 text-sm shadow-lg ${cls}`}>
            <Icon size={18} className="mt-0.5 shrink-0" />
            <span className="flex-1 text-slate-100">{n.text}</span>
            <button type="button" onClick={() => onDismiss(n.id)} className="text-slate-400 hover:text-white" aria-label="Cerrar">
              <X size={14} />
            </button>
          </div>
        )
      })}
    </div>
  )
}
