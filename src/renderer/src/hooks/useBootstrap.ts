import { useCallback, useEffect, useState } from 'react'
import type { AppInfo, Identity, InputCapabilities } from '@shared/ipc'

export interface BootstrapData {
  info: AppInfo
  identity: Identity
  signalingUrl: string
  capabilities: InputCapabilities
}

/** Carga los datos iniciales del proceso main (ID, versión, URL, capacidades). */
export function useBootstrap(): {
  data: BootstrapData | null
  error: string | null
  setSignalingUrl: (url: string) => Promise<void>
} {
  const [data, setData] = useState<BootstrapData | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    const api = window.remotozas
    Promise.all([api.app.getInfo(), api.identity.get(), api.settings.getSignalingUrl(), api.input.getCapabilities()])
      .then(([info, identity, signalingUrl, capabilities]) => {
        if (!cancelled) setData({ info, identity, signalingUrl, capabilities })
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err))
      })
    return () => {
      cancelled = true
    }
  }, [])

  const setSignalingUrl = useCallback(async (url: string) => {
    const effective = await window.remotozas.settings.setSignalingUrl(url)
    setData((prev) => (prev ? { ...prev, signalingUrl: effective } : prev))
  }, [])

  return { data, error, setSignalingUrl }
}
