import { ArrowDownToLine, ArrowUpFromLine, CheckCircle2, FolderOpen, X, XCircle } from 'lucide-react'
import type { TransferInfo } from '@shared/files'

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`
}

interface TransfersPanelProps {
  transfers: TransferInfo[]
  onCancel: (id: string) => void
  onClear: () => void
  className?: string
}

/** Lista de transferencias de archivos con su progreso. */
export function TransfersPanel({ transfers, onCancel, onClear, className = '' }: TransfersPanelProps) {
  if (transfers.length === 0) return null
  const hasFinished = transfers.some((t) => t.status !== 'active' && t.status !== 'queued')

  return (
    <div className={`w-80 rounded-lg border border-panel-600 bg-panel-800/95 p-2 text-sm shadow-xl backdrop-blur ${className}`}>
      <div className="mb-1 flex items-center justify-between px-1 text-xs uppercase tracking-wider text-slate-500">
        Transferencias
        {hasFinished && (
          <button type="button" onClick={onClear} className="normal-case tracking-normal text-slate-400 hover:text-white">
            Limpiar
          </button>
        )}
      </div>
      <ul className="max-h-60 space-y-1 overflow-auto">
        {transfers.map((t) => {
          const pct = t.size > 0 ? Math.min(100, Math.round((t.transferred / t.size) * 100)) : 100
          const running = t.status === 'active' || t.status === 'queued'
          return (
            <li key={`${t.direction}-${t.id}`} className="rounded-md bg-panel-900 px-2 py-1.5" data-transfer-status={t.status}>
              <div className="flex items-center gap-2">
                {t.direction === 'send' ? (
                  <ArrowUpFromLine size={14} className="shrink-0 text-sky-400" />
                ) : (
                  <ArrowDownToLine size={14} className="shrink-0 text-emerald-400" />
                )}
                <span className="min-w-0 flex-1 truncate" title={t.name}>
                  {t.name}
                </span>
                {t.status === 'done' && <CheckCircle2 size={14} className="shrink-0 text-emerald-400" />}
                {(t.status === 'error' || t.status === 'cancelled') && (
                  <XCircle size={14} className="shrink-0 text-red-400" />
                )}
                {running && (
                  <button type="button" onClick={() => onCancel(t.id)} className="text-slate-400 hover:text-red-400" title="Cancelar">
                    <X size={14} />
                  </button>
                )}
                {t.status === 'done' && t.savedPath && (
                  <button
                    type="button"
                    onClick={() => void window.remotozas.files.showInFolder(t.savedPath ?? '')}
                    className="text-slate-400 hover:text-white"
                    title="Mostrar en la carpeta"
                  >
                    <FolderOpen size={14} />
                  </button>
                )}
              </div>
              {running && (
                <div className="mt-1 h-1 overflow-hidden rounded bg-panel-600">
                  <div className="h-full bg-brand-500 transition-[width]" style={{ width: `${pct}%` }} />
                </div>
              )}
              <div className="mt-0.5 text-xs text-slate-500">
                {t.status === 'queued' && 'En cola · '}
                {t.status === 'error' && `${t.error ?? 'Error'} · `}
                {t.status === 'cancelled' && 'Cancelado · '}
                {running ? `${formatBytes(t.transferred)} de ${formatBytes(t.size)} (${pct} %)` : formatBytes(t.size)}
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
