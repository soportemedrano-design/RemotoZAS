import { useEffect, useState } from 'react'
import { Power } from 'lucide-react'
import type { StartupSettings } from '@shared/ipc'

/** Ajustes de inicio con el sistema y funcionamiento en la bandeja. */
export function StartupSection() {
  const [settings, setSettings] = useState<StartupSettings | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    void window.remotozas.app.getStartup().then(setSettings)
  }, [])

  const update = async (patch: Partial<Pick<StartupSettings, 'openAtLogin' | 'closeToTray'>>): Promise<void> => {
    if (!settings) return
    setError(null)
    try {
      setSettings(
        await window.remotozas.app.setStartup({
          openAtLogin: patch.openAtLogin ?? settings.openAtLogin,
          closeToTray: patch.closeToTray ?? settings.closeToTray
        })
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <section>
      <h3 className="mb-2 flex items-center gap-2 font-semibold text-slate-200">
        <Power size={16} />
        Inicio y segundo plano
      </h3>
      {settings === null ? (
        <div className="text-slate-500">Cargando…</div>
      ) : (
        <div className="space-y-2">
          <label className={`flex items-center gap-2 ${settings.openAtLoginAvailable ? '' : 'opacity-50'}`}>
            <input
              type="checkbox"
              className="h-4 w-4 accent-brand-500"
              checked={settings.openAtLogin}
              disabled={!settings.openAtLoginAvailable}
              onChange={(e) => void update({ openAtLogin: e.target.checked })}
            />
            Iniciar RemotoZAS al iniciar sesión en Windows (en la bandeja del sistema)
          </label>
          {!settings.openAtLoginAvailable && (
            <div className="pl-6 text-xs text-slate-500">Disponible solo en la aplicación instalada.</div>
          )}
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              className="h-4 w-4 accent-brand-500"
              checked={settings.closeToTray}
              onChange={(e) => void update({ closeToTray: e.target.checked })}
            />
            Al cerrar la ventana, seguir disponible en la bandeja del sistema
          </label>
          <p className="text-xs text-slate-500">
            Para el acceso desatendido conviene tener ambas opciones activadas. Para salir del todo, usa <em>Salir</em> en el
            icono de la bandeja.
          </p>
          {error && <div className="text-xs text-red-300">{error}</div>}
        </div>
      )}
    </section>
  )
}
