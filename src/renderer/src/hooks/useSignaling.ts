import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { SignalingClient, type SignalingSnapshot } from '../lib/signaling-client'

/**
 * Crea (y recrea si cambia la URL) el cliente de señalización y expone su estado.
 */
export function useSignaling(url: string, peerId: string, deviceName: string): {
  client: SignalingClient
  snapshot: SignalingSnapshot
} {
  const client = useMemo(() => new SignalingClient(url, peerId, deviceName), [url, peerId, deviceName])

  useEffect(() => {
    client.start()
    return () => client.stop()
  }, [client])

  const snapshot = useSyncExternalStore(client.subscribe, client.getSnapshot)
  return { client, snapshot }
}
