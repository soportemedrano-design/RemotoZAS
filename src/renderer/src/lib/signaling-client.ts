import type { ClientMessage, ServerMessage } from '@shared/signaling'
import { ERROR_MESSAGES } from '@shared/signaling'

export type SignalingStatus = 'connecting' | 'online' | 'offline' | 'error'

export interface SignalingSnapshot {
  status: SignalingStatus
  /** Detalle legible del último problema (null si todo va bien). */
  detail: string | null
}

type MessageListener = (message: ServerMessage) => void
type SnapshotListener = () => void

const MIN_RETRY_MS = 1_000
const MAX_RETRY_MS = 10_000

function isServerMessage(value: unknown): value is ServerMessage {
  return typeof value === 'object' && value !== null && typeof (value as { type?: unknown }).type === 'string'
}

/**
 * Cliente WebSocket de señalización con registro automático y reconexión
 * con espera exponencial. Solo está "online" después de recibir `registered`.
 */
export class SignalingClient {
  private ws: WebSocket | null = null
  private snapshot: SignalingSnapshot = { status: 'offline', detail: null }
  private retryAttempt = 0
  private retryTimer: number | null = null
  private running = false
  private readonly messageListeners = new Set<MessageListener>()
  private readonly snapshotListeners = new Set<SnapshotListener>()

  constructor(
    readonly url: string,
    readonly peerId: string,
    readonly deviceName: string
  ) {}

  start(): void {
    if (this.running) return
    this.running = true
    this.open()
  }

  stop(): void {
    this.running = false
    if (this.retryTimer !== null) {
      window.clearTimeout(this.retryTimer)
      this.retryTimer = null
    }
    const ws = this.ws
    this.ws = null
    if (ws) {
      ws.onopen = null
      ws.onmessage = null
      ws.onclose = null
      ws.onerror = null
      ws.close()
    }
    this.setSnapshot({ status: 'offline', detail: null })
  }

  /** Envía un mensaje si el socket está abierto. Devuelve `false` si no se pudo. */
  send(message: ClientMessage): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false
    this.ws.send(JSON.stringify(message))
    return true
  }

  get isOnline(): boolean {
    return this.snapshot.status === 'online'
  }

  getSnapshot = (): SignalingSnapshot => this.snapshot

  subscribe = (listener: SnapshotListener): (() => void) => {
    this.snapshotListeners.add(listener)
    return () => {
      this.snapshotListeners.delete(listener)
    }
  }

  onMessage(listener: MessageListener): () => void {
    this.messageListeners.add(listener)
    return () => {
      this.messageListeners.delete(listener)
    }
  }

  private setSnapshot(next: SignalingSnapshot): void {
    if (next.status === this.snapshot.status && next.detail === this.snapshot.detail) return
    this.snapshot = next
    for (const listener of this.snapshotListeners) listener()
  }

  private open(): void {
    if (!this.running) return
    this.setSnapshot({ status: 'connecting', detail: this.snapshot.detail })

    let ws: WebSocket
    try {
      ws = new WebSocket(this.url)
    } catch (err) {
      this.setSnapshot({ status: 'error', detail: `URL de señalización inválida: ${(err as Error).message}` })
      this.scheduleReconnect()
      return
    }
    this.ws = ws

    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'register', id: this.peerId, name: this.deviceName } satisfies ClientMessage))
    }

    ws.onmessage = (event: MessageEvent) => {
      if (typeof event.data !== 'string') return
      let parsed: unknown
      try {
        parsed = JSON.parse(event.data)
      } catch {
        return
      }
      if (!isServerMessage(parsed)) return

      if (parsed.type === 'registered') {
        this.retryAttempt = 0
        this.setSnapshot({ status: 'online', detail: null })
      } else if (parsed.type === 'error' && parsed.requestType === 'register') {
        this.setSnapshot({ status: 'error', detail: ERROR_MESSAGES[parsed.code] ?? parsed.message })
        ws.close()
        return
      }
      for (const listener of this.messageListeners) listener(parsed)
    }

    ws.onclose = () => {
      if (this.ws !== ws) return
      this.ws = null
      if (this.snapshot.status !== 'error') {
        this.setSnapshot({ status: 'offline', detail: 'Sin conexión con el servidor de señalización.' })
      }
      this.scheduleReconnect()
    }

    ws.onerror = () => {
      // onclose se dispara a continuación y gestiona la reconexión.
    }
  }

  private scheduleReconnect(): void {
    if (!this.running || this.retryTimer !== null) return
    const delay = Math.min(MAX_RETRY_MS, MIN_RETRY_MS * 2 ** this.retryAttempt)
    this.retryAttempt++
    this.retryTimer = window.setTimeout(() => {
      this.retryTimer = null
      this.open()
    }, delay)
  }
}
