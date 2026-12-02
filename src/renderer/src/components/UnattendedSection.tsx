import { useEffect, useState, type FormEvent } from 'react'
import { KeyRound, Loader2 } from 'lucide-react'
import { MIN_UNATTENDED_PASSWORD, type UnattendedStatus } from '@shared/ipc'

function cleanError(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err)
  return text.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

/** Ajustes del acceso desatendido (entrar con contraseña sin que nadie acepte). */
export function UnattendedSection({ locked }: { locked: boolean }) {
  const [status, setStatus] = useState<UnattendedStatus | null>(null)
  const [enabled, setEnabled] = useState(false)
  const [allowControl, setAllowControl] = useState(true)
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    void window.remotozas.unattended.getStatus().then((s) => {
      setStatus(s)
      setEnabled(s.enabled)
      setAllowControl(s.allowControl)
    })
  }, [])

  const needsPassword = enabled && !status?.hasPassword
  const changingPassword = password.length > 0 || confirm.length > 0
  const dirty = status !== null && (enabled !== status.enabled || allowControl !== status.allowControl || changingPassword)

  const save = async (e: FormEvent): Promise<void> => {
    e.preventDefault()
    setError(null)
    setSaved(false)
    if (changingPassword || needsPassword) {
      if (password.length < MIN_UNATTENDED_PASSWORD) {
        setError(`La contraseña debe tener al menos ${MIN_UNATTENDED_PASSWORD} caracteres.`)
        return
      }
      if (password !== confirm) {
        setError('Las contraseñas no coinciden.')
        return
      }
    }
    setSaving(true)
    try {
      const next = await window.remotozas.unattended.configure({
        enabled,
        allowControl,
        ...(changingPassword ? { password } : {})
      })
      setStatus(next)
      setPassword('')
      setConfirm('')
      setSaved(true)
    } catch (err) {
      setError(cleanError(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <section>
      <h3 className="mb-2 flex items-center gap-2 font-semibold text-slate-200">
        <KeyRound size={16} />
        Acceso desatendido
      </h3>
      {status === null ? (
        <div className="text-slate-500">Cargando…</div>
      ) : (
        <form onSubmit={(e) => void save(e)} className="space-y-3">
          <p className="text-xs text-slate-500">
            Permite conectarse a este equipo con contraseña sin que nadie tenga que aceptar. Funciona mientras RemotoZAS esté
            abierto y haya una sesión de Windows iniciada.
          </p>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              data-unattended-enabled
              className="h-4 w-4 accent-brand-500"
              checked={enabled}
              disabled={locked}
              onChange={(e) => setEnabled(e.target.checked)}
            />
            Activar acceso desatendido
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              className="h-4 w-4 accent-brand-500"
              checked={allowControl}
              disabled={locked}
              onChange={(e) => setAllowControl(e.target.checked)}
            />
            Permitir control, portapapeles y archivos en sesiones desatendidas
          </label>
          <div className="grid grid-cols-2 gap-2">
            <input
              type="password"
              data-unattended-password
              autoComplete="new-password"
              placeholder={status.hasPassword ? 'Nueva contraseña (opcional)' : 'Contraseña'}
              value={password}
              disabled={locked}
              maxLength={128}
              onChange={(e) => setPassword(e.target.value)}
              className="rounded-md border border-panel-600 bg-panel-900 px-3 py-2 text-slate-100 outline-none focus:border-brand-500 disabled:opacity-60"
            />
            <input
              type="password"
              data-unattended-confirm
              autoComplete="new-password"
              placeholder="Repetir contraseña"
              value={confirm}
              disabled={locked}
              maxLength={128}
              onChange={(e) => setConfirm(e.target.value)}
              className="rounded-md border border-panel-600 bg-panel-900 px-3 py-2 text-slate-100 outline-none focus:border-brand-500 disabled:opacity-60"
            />
          </div>
          <div className="flex items-center gap-3">
            <button type="submit" data-unattended-save disabled={locked || saving || !dirty} className="btn-primary">
              {saving && <Loader2 size={14} className="animate-spin" />}
              Guardar
            </button>
            {saved && !dirty && <span className="text-xs text-emerald-300">Guardado.</span>}
            {status.enabled && !dirty && !saved && <span className="text-xs text-emerald-300">Activo.</span>}
          </div>
          {status.lockedUntil && (
            <div className="text-xs text-amber-300">
              Bloqueado por intentos fallidos hasta las {new Date(status.lockedUntil).toLocaleTimeString()}.
            </div>
          )}
          {error && <div className="text-xs text-red-300">{error}</div>}
          {locked && <div className="text-xs text-amber-300">Finaliza la sesión actual para cambiar estos ajustes.</div>}
        </form>
      )}
    </section>
  )
}
