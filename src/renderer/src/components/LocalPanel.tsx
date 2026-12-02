import { useEffect, useState } from 'react'
import { Check, Copy, Monitor } from 'lucide-react'
import type { SignalingSnapshot } from '../lib/signaling-client'
import { StatusDot } from './StatusDot'

interface LocalPanelProps {
  formattedId: string
  rawId: string
  deviceName: string
  signaling: SignalingSnapshot
  signalingUrl: string
}

export function LocalPanel({ formattedId, rawId, deviceName, signaling, signalingUrl }: LocalPanelProps) {
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 1_500)
    return () => window.clearTimeout(timer)
  }, [copied])

  const copy = async (): Promise<void> => {
    await window.remotozas.clipboard.writeText(rawId)
    setCopied(true)
  }

  return (
    <section className="card flex flex-col gap-5">
      <div className="flex items-center gap-2 text-sm font-medium uppercase tracking-wider text-slate-400">
        <Monitor size={16} />
        Este puesto de trabajo
      </div>

      <div>
        <div className="mb-1 text-xs text-slate-500">Tu dirección</div>
        <div className="flex items-center gap-3">
          <span className="select-text font-mono text-4xl font-semibold tracking-wider text-white">{formattedId}</span>
          <button
            type="button"
            onClick={() => void copy()}
            className="rounded-md p-2 text-slate-400 transition-colors hover:bg-panel-700 hover:text-white"
            title="Copiar ID"
          >
            {copied ? <Check size={20} className="text-emerald-400" /> : <Copy size={20} />}
          </button>
        </div>
        <div className="mt-1 text-sm text-slate-400">{deviceName}</div>
      </div>

      <div className="mt-auto space-y-1 border-t border-panel-600 pt-4">
        <StatusDot status={signaling.status} detail={signaling.detail} />
        <div className="truncate font-mono text-xs text-slate-500" title={signalingUrl}>
          {signalingUrl}
        </div>
        {signaling.detail && signaling.status !== 'online' && (
          <div className="text-xs text-red-300">{signaling.detail}</div>
        )}
      </div>
    </section>
  )
}
