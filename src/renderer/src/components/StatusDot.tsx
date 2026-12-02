import type { SignalingStatus } from '../lib/signaling-client'

const STYLES: Record<SignalingStatus, { dot: string; label: string }> = {
  online: { dot: 'bg-emerald-500 shadow-[0_0_8px] shadow-emerald-500/70', label: 'Listo para conectar' },
  connecting: { dot: 'bg-amber-400 animate-pulse', label: 'Conectando al servidor…' },
  offline: { dot: 'bg-red-500', label: 'Sin conexión con el servidor' },
  error: { dot: 'bg-red-500', label: 'Error del servidor' }
}

export function StatusDot({ status, detail }: { status: SignalingStatus; detail: string | null }) {
  const style = STYLES[status]
  return (
    <div className="flex items-center gap-2 text-sm" title={detail ?? undefined}>
      <span className={`inline-block h-2.5 w-2.5 rounded-full ${style.dot}`} />
      <span className={status === 'online' ? 'text-emerald-400' : status === 'connecting' ? 'text-amber-300' : 'text-red-400'}>
        {style.label}
      </span>
    </div>
  )
}
