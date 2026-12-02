import { useEffect, useState } from 'react'
import { Check, MonitorDown, MousePointer2, X } from 'lucide-react'
import { formatPeerId } from '@shared/signaling'
import { Modal } from './Modal'

interface IncomingRequestModalProps {
  peerId: string
  peerName: string | null
  controlAvailable: boolean
  controlUnavailableReason?: string
  /** Se intentó acceso desatendido pero este equipo no lo tiene activado. */
  unattendedUnavailable?: boolean
  onAccept: (allowControl: boolean) => void
  onReject: () => void
}

/** El servidor caduca la solicitud a los 30 s; la cuenta atrás es solo informativa. */
const REQUEST_TIMEOUT_S = 30

export function IncomingRequestModal({
  peerId,
  peerName,
  controlAvailable,
  controlUnavailableReason,
  unattendedUnavailable = false,
  onAccept,
  onReject
}: IncomingRequestModalProps) {
  const [allowControl, setAllowControl] = useState(controlAvailable)
  const [remaining, setRemaining] = useState(REQUEST_TIMEOUT_S)
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    const timer = window.setInterval(() => setRemaining((r) => Math.max(0, r - 1)), 1_000)
    return () => window.clearInterval(timer)
  }, [])

  return (
    <Modal
      title="Solicitud de conexión entrante"
      icon={<MonitorDown size={18} className="text-brand-400" />}
      footer={
        <>
          <button type="button" onClick={onReject} disabled={submitting} className="btn-ghost">
            <X size={16} />
            Rechazar
          </button>
          <button
            type="button"
            autoFocus
            disabled={submitting}
            onClick={() => {
              setSubmitting(true)
              onAccept(allowControl && controlAvailable)
            }}
            className="btn bg-emerald-600 text-white hover:bg-emerald-500"
          >
            <Check size={16} />
            Aceptar
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <div>
          <div className="font-mono text-3xl font-semibold tracking-wider">{formatPeerId(peerId)}</div>
          {peerName && <div className="text-sm text-slate-400">{peerName}</div>}
        </div>
        <p className="text-sm text-slate-300">
          Este equipo quiere <strong>ver tu pantalla</strong>. Acepta solo si conoces a quien lo solicita.
        </p>
        {unattendedUnavailable && (
          <p className="rounded-md bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
            Ha intentado entrar con contraseña, pero el acceso desatendido no está activado en este equipo.
          </p>
        )}

        <label
          className={`flex items-start gap-3 rounded-md border border-panel-600 bg-panel-900 p-3 text-sm ${
            controlAvailable ? 'cursor-pointer' : 'cursor-not-allowed opacity-60'
          }`}
        >
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 accent-brand-500"
            checked={allowControl && controlAvailable}
            disabled={!controlAvailable}
            onChange={(e) => setAllowControl(e.target.checked)}
          />
          <span>
            <span className="flex items-center gap-1.5 font-medium">
              <MousePointer2 size={14} />
              Permitir control, portapapeles y envío de archivos
            </span>
            <span className="text-xs text-slate-400">
              {controlAvailable
                ? 'Podrás revocarlo en cualquier momento.'
                : controlUnavailableReason ?? 'El control remoto no está disponible en este equipo.'}
            </span>
          </span>
        </label>

        <div className="text-right text-xs text-slate-500">Caduca en {remaining} s</div>
      </div>
    </Modal>
  )
}
