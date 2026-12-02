import { MonitorSmartphone, Settings } from 'lucide-react'

export function Header({ profile, onOpenSettings }: { profile: string | null; onOpenSettings: () => void }) {
  return (
    <header className="flex h-12 shrink-0 items-center justify-between border-b border-panel-600 bg-panel-800 px-4">
      <div className="flex items-center gap-2">
        <div className="flex h-7 w-7 items-center justify-center rounded-md bg-brand-500">
          <MonitorSmartphone size={16} className="text-white" />
        </div>
        <span className="text-base font-semibold tracking-tight">
          Remoto<span className="text-brand-500">ZAS</span>
        </span>
        {profile && (
          <span className="ml-2 rounded bg-panel-600 px-2 py-0.5 font-mono text-xs text-slate-300">perfil: {profile}</span>
        )}
      </div>
      <button type="button" onClick={onOpenSettings} className="btn-ghost px-3 py-1.5" title="Ajustes">
        <Settings size={16} />
        Ajustes
      </button>
    </header>
  )
}
