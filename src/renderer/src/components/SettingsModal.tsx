import { useEffect, useState, type FormEvent } from 'react'
import { Cpu, Loader2, Monitor, RefreshCw, Server, Settings } from 'lucide-react'
import type { AppInfo, InputCapabilities, ScreenSource } from '@shared/ipc'
import { Modal } from './Modal'
import { StartupSection } from './StartupSection'
import { UnattendedSection } from './UnattendedSection'

interface SettingsModalProps {
  info: AppInfo
  capabilities: InputCapabilities
  signalingUrl: string
  /** Bloquea cambios mientras hay una sesión activa. */
  locked: boolean
  onSaveSignalingUrl: (url: string) => Promise<void>
  onClose: () => void
}

export function SettingsModal({ info, capabilities, signalingUrl, locked, onSaveSignalingUrl, onClose }: SettingsModalProps) {
  const [url, setUrl] = useState(signalingUrl)
  const [urlError, setUrlError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [sources, setSources] = useState<ScreenSource[] | null>(null)
  const [loadingSources, setLoadingSources] = useState(false)

  const loadSources = async (): Promise<void> => {
    setLoadingSources(true)
    try {
      setSources(await window.remotozas.screen.listSources())
    } catch {
      setSources([])
    } finally {
      setLoadingSources(false)
    }
  }

  useEffect(() => {
    void loadSources()
  }, [])

  const saveUrl = async (e: FormEvent): Promise<void> => {
    e.preventDefault()
    setUrlError(null)
    setSaving(true)
    try {
      await onSaveSignalingUrl(url.trim())
    } catch (err) {
      setUrlError(err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(err))
    } finally {
      setSaving(false)
    }
  }

  const select = async (id: string): Promise<void> => {
    const selected = await window.remotozas.screen.selectSource(id)
    if (selected) setSources((prev) => prev?.map((s) => ({ ...s, selected: s.id === id })) ?? prev)
  }

  return (
    <Modal title="Ajustes" icon={<Settings size={18} />} onClose={onClose} width="max-w-2xl">
      <div className="space-y-6 text-sm">
        {/* Servidor */}
        <section>
          <h3 className="mb-2 flex items-center gap-2 font-semibold text-slate-200">
            <Server size={16} />
            Servidor de señalización
          </h3>
          <form onSubmit={(e) => void saveUrl(e)} className="flex gap-2">
            <input
              value={url}
              disabled={locked}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="ws://localhost:8080"
              className="min-w-0 flex-1 rounded-md border border-panel-600 bg-panel-900 px-3 py-2 font-mono text-slate-100 outline-none focus:border-brand-500 disabled:opacity-60"
            />
            <button type="submit" disabled={locked || saving || url.trim() === signalingUrl} className="btn-primary">
              {saving && <Loader2 size={14} className="animate-spin" />}
              Guardar
            </button>
          </form>
          {urlError && <div className="mt-1 text-xs text-red-300">{urlError}</div>}
          {locked && <div className="mt-1 text-xs text-amber-300">Finaliza la sesión actual para cambiar el servidor.</div>}
          <p className="mt-1 text-xs text-slate-500">
            La variable de entorno <code className="font-mono">REMOTOZAS_SIGNALING_URL</code> tiene prioridad sobre este valor.
          </p>
        </section>

        {/* Pantalla */}
        <section>
          <div className="mb-2 flex items-center justify-between">
            <h3 className="flex items-center gap-2 font-semibold text-slate-200">
              <Monitor size={16} />
              Pantalla que se compartirá
            </h3>
            <button type="button" onClick={() => void loadSources()} className="btn-ghost px-2 py-1 text-xs" disabled={loadingSources}>
              <RefreshCw size={12} className={loadingSources ? 'animate-spin' : ''} />
              Actualizar
            </button>
          </div>
          {sources === null ? (
            <div className="text-slate-500">Cargando pantallas…</div>
          ) : sources.length === 0 ? (
            <div className="text-slate-500">No se encontraron pantallas.</div>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {sources.map((s) => (
                <button
                  type="button"
                  key={s.id}
                  disabled={locked}
                  onClick={() => void select(s.id)}
                  className={`overflow-hidden rounded-md border text-left transition-colors disabled:opacity-60 ${
                    s.selected ? 'border-brand-500 ring-1 ring-brand-500' : 'border-panel-600 hover:border-slate-500'
                  }`}
                >
                  <div className="aspect-video bg-panel-900">
                    {s.thumbnail && <img src={s.thumbnail} alt={s.name} className="h-full w-full object-contain" />}
                  </div>
                  <div className="px-2 py-1.5">
                    <div className="truncate font-medium">{s.name}</div>
                    {s.width > 0 && (
                      <div className="text-xs text-slate-500">
                        {s.width}×{s.height}
                      </div>
                    )}
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>

        {/* Control */}
        <section>
          <h3 className="mb-2 flex items-center gap-2 font-semibold text-slate-200">
            <Cpu size={16} />
            Control remoto de este equipo
          </h3>
          {capabilities.available ? (
            <div className="text-emerald-300">
              Disponible (motor: <span className="font-mono">{capabilities.backend}</span>)
            </div>
          ) : (
            <div className="text-amber-300">{capabilities.reason ?? 'No disponible: solo se podrá ver la pantalla.'}</div>
          )}
        </section>

        <UnattendedSection locked={locked} />

        <StartupSection />

        <section className="border-t border-panel-600 pt-3 text-xs text-slate-500">
          RemotoZAS {info.version} · Electron {info.electron} · {info.platform}
          {info.profile ? ` · perfil ${info.profile}` : ''}
        </section>
      </div>
    </Modal>
  )
}
