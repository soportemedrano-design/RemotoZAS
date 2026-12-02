import { useState, type FormEvent } from 'react'
import { ArrowRight, Clock, KeyRound, Loader2, MonitorUp, X } from 'lucide-react'
import { formatPeerId, isValidPeerId, normalizePeerId } from '@shared/signaling'
import { loadRecent, pushRecent, removeRecent } from '../lib/recent'

interface RemotePanelProps {
  online: boolean
  /** Solicitud en curso hacia este ID (o null). */
  requestingId: string | null
  /** Con contraseña se solicita acceso desatendido. */
  onConnect: (id: string, password?: string) => boolean
  onCancel: () => void
}

/** Formatea mientras se escribe: "123456" → "123 456". */
function formatPartial(input: string): string {
  const digits = input.replace(/\D/g, '').slice(0, 9)
  return digits.replace(/(\d{3})(?=\d)/g, '$1 ')
}

export function RemotePanel({ online, requestingId, onConnect, onCancel }: RemotePanelProps) {
  const [value, setValue] = useState('')
  const [recent, setRecent] = useState<string[]>(() => loadRecent())
  const [showPassword, setShowPassword] = useState(false)
  const [password, setPassword] = useState('')

  const normalized = normalizePeerId(value)
  const valid = isValidPeerId(normalized)
  const busy = requestingId !== null

  const connectTo = (id: string): void => {
    const pw = showPassword && password.length > 0 ? password : undefined
    if (onConnect(id, pw)) {
      setRecent(pushRecent(id))
      setPassword('')
    }
  }

  const submit = (e: FormEvent): void => {
    e.preventDefault()
    if (valid && online && !busy) connectTo(normalized)
  }

  return (
    <section className="card flex flex-col gap-5">
      <div className="flex items-center gap-2 text-sm font-medium uppercase tracking-wider text-slate-400">
        <MonitorUp size={16} />
        Puesto de trabajo remoto
      </div>

      <form onSubmit={submit} className="flex flex-col gap-3">
        <label htmlFor="remote-id" className="text-xs text-slate-500">
          Introduce la dirección del puesto remoto
        </label>
        <div className="flex gap-2">
          <input
            id="remote-id"
            autoFocus
            inputMode="numeric"
            autoComplete="off"
            placeholder="000 000 000"
            value={value}
            disabled={busy}
            onChange={(e) => setValue(formatPartial(e.target.value))}
            className="min-w-0 flex-1 rounded-md border border-panel-600 bg-panel-900 px-4 py-3 font-mono text-2xl tracking-wider text-white outline-none placeholder:text-slate-600 focus:border-brand-500 disabled:opacity-60"
          />
          {busy ? (
            <button type="button" onClick={onCancel} className="btn-ghost px-5">
              <X size={18} />
              Cancelar
            </button>
          ) : (
            <button type="submit" disabled={!valid || !online} className="btn-primary px-5">
              Conectar
              <ArrowRight size={18} />
            </button>
          )}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => setShowPassword((v) => !v)}
            className={`flex items-center gap-1.5 text-xs ${showPassword ? 'text-brand-400' : 'text-slate-500 hover:text-slate-300'}`}
          >
            <KeyRound size={12} />
            Acceso desatendido (con contraseña)
          </button>
        </div>
        {showPassword && (
          <input
            id="remote-password"
            type="password"
            autoComplete="off"
            placeholder="Contraseña del equipo remoto"
            value={password}
            disabled={busy}
            maxLength={128}
            onChange={(e) => setPassword(e.target.value)}
            className="rounded-md border border-panel-600 bg-panel-900 px-4 py-2 text-white outline-none placeholder:text-slate-600 focus:border-brand-500 disabled:opacity-60"
          />
        )}
        {busy && (
          <div className="flex items-center gap-2 rounded-md bg-panel-700 px-3 py-2 text-sm text-slate-300">
            <Loader2 size={16} className="animate-spin text-brand-400" />
            {password || showPassword ? `Conectando con ${formatPeerId(requestingId)}…` : `Esperando a que ${formatPeerId(requestingId)} acepte la conexión…`}
          </div>
        )}
        {!online && !busy && (
          <div className="text-xs text-amber-300">Necesitas conexión con el servidor de señalización para conectar.</div>
        )}
      </form>

      {recent.length > 0 && (
        <div className="mt-auto border-t border-panel-600 pt-4">
          <div className="mb-2 flex items-center gap-1.5 text-xs uppercase tracking-wider text-slate-500">
            <Clock size={12} />
            Sesiones recientes
          </div>
          <div className="flex flex-wrap gap-2">
            {recent.map((id) => (
              <div key={id} className="group flex items-center rounded-md bg-panel-700 text-sm">
                <button
                  type="button"
                  disabled={busy || !online}
                  onClick={() => {
                    setValue(formatPeerId(id))
                    connectTo(id)
                  }}
                  className="py-1.5 pl-3 pr-1 font-mono text-slate-200 hover:text-white disabled:opacity-50"
                >
                  {formatPeerId(id)}
                </button>
                <button
                  type="button"
                  onClick={() => setRecent(removeRecent(id))}
                  className="px-2 text-slate-500 opacity-0 transition-opacity hover:text-red-400 group-hover:opacity-100"
                  title="Quitar de recientes"
                >
                  <X size={12} />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  )
}
