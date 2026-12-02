import { useRef } from 'react'
import { Eye, KeyRound, Loader2, MousePointer2, MousePointerBan, Paperclip, PhoneOff, ShieldAlert } from 'lucide-react'
import { EMERGENCY_SHORTCUT_LABEL } from '@shared/ipc'
import { formatPeerId } from '@shared/signaling'
import type { WebRTCApi } from '../hooks/useWebRTC'
import { TransfersPanel } from './TransfersPanel'

interface HostSessionPanelProps {
  rtc: WebRTCApi
}

/** Se muestra en el equipo que comparte su pantalla mientras dura la sesión. */
export function HostSessionPanel({ rtc }: HostSessionPanelProps) {
  const session = rtc.state
  const fileInputRef = useRef<HTMLInputElement>(null)
  const onToggleControl = (allowed: boolean): void => void rtc.setHostControlAllowed(allowed)
  const onHangup = rtc.hangup
  const connected = session.phase === 'connected' && !session.awaitingAuth
  const peer = session.peerId ? formatPeerId(session.peerId) : '—'

  return (
    <section className="card flex flex-col gap-5 border-brand-500/60 ring-1 ring-brand-500/30">
      <div className="flex items-center gap-2 text-sm font-medium uppercase tracking-wider text-brand-400">
        <Eye size={16} />
        Sesión entrante activa
      </div>

      <div>
        <div className="flex items-center gap-3">
          <div className="font-mono text-3xl font-semibold tracking-wider">{peer}</div>
          {session.mode === 'unattended' && (
            <span className="flex items-center gap-1 rounded bg-panel-600 px-2 py-0.5 text-xs text-slate-200" data-unattended-badge>
              <KeyRound size={12} />
              Acceso desatendido
            </span>
          )}
        </div>
        {session.peerName && <div className="text-sm text-slate-400">{session.peerName}</div>}
        <div className="mt-2 flex items-center gap-2 text-sm">
          {connected ? (
            <>
              <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-brand-500" />
              <span className="text-slate-200">Está viendo tu pantalla</span>
            </>
          ) : (
            <>
              <Loader2 size={14} className="animate-spin text-amber-300" />
              <span className="text-amber-200">
                {session.awaitingAuth ? 'Verificando la contraseña de acceso desatendido…' : 'Estableciendo conexión…'}
              </span>
            </>
          )}
        </div>
      </div>

      <button
        type="button"
        disabled={!session.controlAvailable}
        onClick={() => onToggleControl(!session.hostAllowsControl)}
        className={`flex items-center justify-between rounded-md border px-4 py-3 text-left text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
          session.hostAllowsControl
            ? 'border-emerald-500/50 bg-emerald-500/10 hover:bg-emerald-500/20'
            : 'border-panel-600 bg-panel-900 hover:bg-panel-700'
        }`}
      >
        <span className="flex items-center gap-2">
          {session.hostAllowsControl ? (
            <MousePointer2 size={18} className="text-emerald-400" />
          ) : (
            <MousePointerBan size={18} className="text-slate-400" />
          )}
          <span>
            <span className="block font-medium">
              {session.hostAllowsControl ? 'Control remoto permitido' : 'Solo visualización'}
            </span>
            <span className="text-xs text-slate-400">
              {session.controlAvailable
                ? session.hostAllowsControl
                  ? 'Pulsa para bloquear ratón y teclado remotos'
                  : 'Pulsa para permitir el control'
                : 'Control no disponible en este equipo'}
            </span>
          </span>
        </span>
      </button>

      {session.hostAllowsControl && (
        <div className="flex items-start gap-2 rounded-md bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          <ShieldAlert size={14} className="mt-0.5 shrink-0" />
          <span>
            Pulsa <kbd className="rounded bg-panel-600 px-1 font-mono">{EMERGENCY_SHORTCUT_LABEL}</kbd> para revocar el control al
            instante.
          </span>
        </div>
      )}

      <div className="flex flex-col gap-2">
        <button
          type="button"
          disabled={!connected}
          onClick={() => fileInputRef.current?.click()}
          className="btn-ghost justify-start"
          title="Enviar archivos al equipo que te está viendo"
        >
          <Paperclip size={16} />
          Enviar archivos
        </button>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          hidden
          data-send-files
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) rtc.sendFiles([...e.target.files])
            e.target.value = ''
          }}
        />
        <TransfersPanel transfers={session.transfers} onCancel={rtc.cancelTransfer} onClear={rtc.clearTransfers} className="w-full" />
      </div>

      <button type="button" onClick={onHangup} className="btn mt-auto bg-red-600 text-white hover:bg-red-500">
        <PhoneOff size={16} />
        Finalizar sesión
      </button>
    </section>
  )
}
