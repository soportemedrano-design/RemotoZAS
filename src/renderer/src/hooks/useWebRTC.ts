import { useEffect, useMemo, useSyncExternalStore } from 'react'
import {
  parseHostToViewerMessage,
  parseRemoteInputEvent,
  type HostToViewerMessage,
  type RemoteInputEvent
} from '@shared/input'
import {
  ERROR_MESSAGES,
  formatPeerId,
  isValidPeerId,
  normalizePeerId,
  type HangupReason,
  type ServerMessage,
  type SignalPayload
} from '@shared/signaling'
import type { SignalingClient } from '../lib/signaling-client'
import { CAPTURE_CONSTRAINTS, ICE_SERVERS, INPUT_CHANNEL_ID, INPUT_CHANNEL_LABEL } from '../lib/rtc-config'

export type SessionPhase = 'idle' | 'requesting' | 'incoming' | 'connecting' | 'connected'
export type SessionRole = 'viewer' | 'host'

export interface SessionState {
  phase: SessionPhase
  role: SessionRole | null
  sessionId: string | null
  peerId: string | null
  peerName: string | null
  /** Vídeo del escritorio remoto (solo visor). */
  remoteStream: MediaStream | null
  /** El usuario del host permite el control. */
  hostAllowsControl: boolean
  /** El host tiene motor de entrada nativo (nut-js/robotjs). */
  controlAvailable: boolean
  /** El visor ha activado el envío de ratón/teclado. */
  viewerControlEnabled: boolean
  /** Estado ICE/DTLS de la conexión P2P. */
  connectionState: RTCPeerConnectionState | null
}

export type NoticeKind = 'info' | 'success' | 'warning' | 'error'
export type NoticeHandler = (kind: NoticeKind, text: string) => void

const IDLE: SessionState = {
  phase: 'idle',
  role: null,
  sessionId: null,
  peerId: null,
  peerName: null,
  remoteStream: null,
  hostAllowsControl: false,
  controlAvailable: false,
  viewerControlEnabled: true,
  connectionState: null
}

const HANGUP_TEXT: Record<HangupReason, string> = {
  hangup: 'El otro equipo ha finalizado la sesión.',
  cancelled: 'El otro equipo canceló la solicitud.',
  disconnected: 'El otro equipo se ha desconectado.',
  timeout: 'La solicitud ha caducado sin respuesta.'
}

/**
 * Máquina de estados de una sesión remota (visor o host).
 *
 *  Visor (A): idle → requesting → connecting → connected
 *  Host  (B): idle → incoming → connecting → connected
 *
 * El host crea la oferta SDP (es quien añade la pista de vídeo) y el DataChannel
 * de entrada se negocia de antemano con id fijo en ambos extremos.
 */
export class WebRTCSessionController {
  private state: SessionState = IDLE
  private readonly listeners = new Set<() => void>()
  private noticeHandler: NoticeHandler = () => undefined

  private pc: RTCPeerConnection | null = null
  private channel: RTCDataChannel | null = null
  private localStream: MediaStream | null = null
  private pendingIce: RTCIceCandidateInit[] = []
  private signalChain: Promise<void> = Promise.resolve()
  /** El visor canceló antes de recibir `request-sent` (aún sin sessionId). */
  private cancelPending = false
  private localControlAvailable = false
  private detachFns: Array<() => void> = []

  constructor(private readonly client: SignalingClient) {}

  // ----------------------------------------------------------------------
  // Integración con React
  // ----------------------------------------------------------------------

  getSnapshot = (): SessionState => this.state

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  setNoticeHandler(handler: NoticeHandler): void {
    this.noticeHandler = handler
  }

  attach(): void {
    if (this.detachFns.length > 0) return
    this.detachFns.push(this.client.onMessage((m) => this.onServerMessage(m)))
    this.detachFns.push(
      this.client.subscribe(() => {
        const { status } = this.client.getSnapshot()
        if (status !== 'online' && this.state.phase !== 'idle') {
          this.teardown('error', 'Se perdió la conexión con el servidor de señalización.')
        }
      })
    )
    this.detachFns.push(window.remotozas.host.onControlRevoked(() => this.onControlRevoked()))
    void window.remotozas.input.getCapabilities().then((caps) => {
      this.localControlAvailable = caps.available
    })
  }

  detach(): void {
    for (const fn of this.detachFns) fn()
    this.detachFns = []
    if (this.state.phase !== 'idle') this.hangup()
  }

  private set(patch: Partial<SessionState>): void {
    this.state = { ...this.state, ...patch }
    for (const listener of this.listeners) listener()
  }

  private notice(kind: NoticeKind, text: string): void {
    this.noticeHandler(kind, text)
  }

  // ----------------------------------------------------------------------
  // Acciones del usuario
  // ----------------------------------------------------------------------

  /** Visor: solicita conectarse al puesto indicado. */
  connect(rawId: string): boolean {
    const targetId = normalizePeerId(rawId)
    if (!isValidPeerId(targetId)) {
      this.notice('warning', 'Introduce un ID válido de 9 dígitos.')
      return false
    }
    if (this.state.phase !== 'idle') {
      this.notice('warning', 'Ya hay una sesión o solicitud en curso.')
      return false
    }
    if (targetId === this.client.peerId) {
      this.notice('warning', ERROR_MESSAGES.SELF_CONNECT)
      return false
    }
    if (!this.client.send({ type: 'connect-request', targetId })) {
      this.notice('error', 'No hay conexión con el servidor de señalización.')
      return false
    }
    this.cancelPending = false
    this.set({ ...IDLE, phase: 'requesting', role: 'viewer', peerId: targetId })
    return true
  }

  /** Host: acepta la solicitud entrante. */
  async accept(allowControl: boolean): Promise<void> {
    const { phase, role, sessionId, peerId } = this.state
    if (phase !== 'incoming' || role !== 'host' || !sessionId || !peerId) return

    const allow = allowControl && this.localControlAvailable
    // El main solo entregará la pantalla si la sesión está registrada antes de capturar.
    await window.remotozas.host.setSession({ sessionId, peerId, allowControl: allow })

    if (this.state.phase !== 'incoming' || this.state.sessionId !== sessionId) {
      // La solicitud se canceló mientras tanto.
      await window.remotozas.host.setSession(null)
      return
    }
    this.set({ phase: 'connecting', hostAllowsControl: allow, controlAvailable: this.localControlAvailable })
    this.client.send({ type: 'connect-response', sessionId, accepted: true })
  }

  /** Host: rechaza la solicitud entrante. */
  reject(): void {
    const { phase, sessionId } = this.state
    if (phase !== 'incoming' || !sessionId) return
    this.client.send({ type: 'connect-response', sessionId, accepted: false })
    this.set(IDLE)
  }

  /** Cualquier rol: termina la sesión o cancela la solicitud. */
  hangup(): void {
    const { phase, sessionId } = this.state
    if (phase === 'idle') return
    if (phase === 'incoming') {
      this.reject()
      return
    }
    if (sessionId) this.client.send({ type: 'hangup', sessionId })
    else if (phase === 'requesting') this.cancelPending = true
    this.teardown(null, null)
  }

  /** Host: permite o bloquea el control remoto durante la sesión. */
  async setHostControlAllowed(allowed: boolean): Promise<void> {
    if (this.state.role !== 'host' || this.state.phase === 'idle') return
    const allow = allowed && this.localControlAvailable
    await window.remotozas.host.setControlAllowed(allow)
    this.set({ hostAllowsControl: allow })
    this.sendControlState()
  }

  /** Visor: activa/desactiva el envío de ratón y teclado. */
  setViewerControlEnabled(enabled: boolean): void {
    if (this.state.role !== 'viewer') return
    if (!enabled) this.sendRaw({ t: 'release-all' })
    this.set({ viewerControlEnabled: enabled })
  }

  /** Visor: envía un evento de entrada al host si el control está permitido. */
  sendInput(event: RemoteInputEvent): void {
    const s = this.state
    if (s.role !== 'viewer' || s.phase !== 'connected') return
    if (!s.viewerControlEnabled || !s.hostAllowsControl || !s.controlAvailable) return
    this.sendRaw(event)
  }

  // ----------------------------------------------------------------------
  // Mensajes del servidor de señalización
  // ----------------------------------------------------------------------

  private onServerMessage(message: ServerMessage): void {
    const s = this.state

    switch (message.type) {
      case 'request-sent': {
        if (s.role !== 'viewer' || s.phase !== 'requesting' || s.peerId !== message.targetId) {
          // Respuesta a una solicitud que el usuario ya canceló.
          if (this.cancelPending) this.client.send({ type: 'hangup', sessionId: message.sessionId })
          this.cancelPending = false
          return
        }
        this.set({ sessionId: message.sessionId })
        return
      }

      case 'error': {
        if (message.requestType === 'connect-request' && s.phase === 'requesting') {
          this.set(IDLE)
          this.notice('error', ERROR_MESSAGES[message.code] ?? message.message)
        } else if (message.requestType !== 'register') {
          this.notice('warning', ERROR_MESSAGES[message.code] ?? message.message)
        }
        return
      }

      case 'request-rejected': {
        if (s.sessionId !== message.sessionId) return
        this.set(IDLE)
        this.notice(
          'warning',
          message.reason === 'timeout'
            ? `${formatPeerId(message.peerId)} no respondió a tiempo.`
            : `${formatPeerId(message.peerId)} ha rechazado la conexión.`
        )
        return
      }

      case 'request-accepted': {
        if (s.sessionId !== message.sessionId || s.role !== 'viewer') return
        this.set({ phase: 'connecting' })
        this.createViewerPeer()
        return
      }

      case 'incoming-request': {
        if (s.phase !== 'idle') {
          this.client.send({ type: 'connect-response', sessionId: message.sessionId, accepted: false })
          return
        }
        this.set({
          ...IDLE,
          phase: 'incoming',
          role: 'host',
          sessionId: message.sessionId,
          peerId: message.fromId,
          peerName: message.fromName ?? null,
          controlAvailable: this.localControlAvailable
        })
        window.remotozas.window.requestAttention()
        return
      }

      case 'session-started': {
        if (s.sessionId !== message.sessionId || s.role !== 'host') return
        void this.startHosting(message.sessionId)
        return
      }

      case 'signal': {
        if (s.sessionId !== message.sessionId) return
        const payload = message.payload
        this.signalChain = this.signalChain
          .then(() => this.handleSignal(payload))
          .catch((err: unknown) => {
            console.error('[webrtc] error de señalización', err)
            this.notice('error', 'Error negociando la conexión P2P.')
            this.hangup()
          })
        return
      }

      case 'peer-hangup': {
        if (s.sessionId !== message.sessionId) return
        this.teardown(message.reason === 'timeout' ? 'warning' : 'info', HANGUP_TEXT[message.reason])
        return
      }

      case 'registered':
        return
    }
  }

  // ----------------------------------------------------------------------
  // WebRTC
  // ----------------------------------------------------------------------

  private createPeer(): RTCPeerConnection {
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS })
    const sessionId = this.state.sessionId

    pc.onicecandidate = (event) => {
      if (!event.candidate || !sessionId || this.pc !== pc) return
      const c = event.candidate.toJSON()
      this.client.send({
        type: 'signal',
        sessionId,
        payload: {
          kind: 'ice',
          candidate: {
            candidate: c.candidate ?? '',
            sdpMid: c.sdpMid ?? null,
            sdpMLineIndex: c.sdpMLineIndex ?? null,
            usernameFragment: c.usernameFragment ?? null
          }
        }
      })
    }

    pc.onconnectionstatechange = () => {
      if (this.pc !== pc) return
      const connectionState = pc.connectionState
      this.set({ connectionState })
      if (connectionState === 'connected' && this.state.phase === 'connecting') {
        this.set({ phase: 'connected' })
      } else if (connectionState === 'failed') {
        this.notice('error', 'No se pudo establecer la conexión directa entre los equipos.')
        this.hangup()
      }
    }

    pc.ontrack = (event) => {
      if (this.pc !== pc || this.state.role !== 'viewer') return
      const stream = event.streams[0] ?? new MediaStream([event.track])
      this.set({ remoteStream: stream })
    }

    const channel = pc.createDataChannel(INPUT_CHANNEL_LABEL, {
      negotiated: true,
      id: INPUT_CHANNEL_ID,
      ordered: true
    })
    channel.onopen = () => {
      if (this.state.role === 'host') this.sendControlState()
    }
    channel.onmessage = (event: MessageEvent) => this.onChannelMessage(event)

    this.pc = pc
    this.channel = channel
    this.pendingIce = []
    return pc
  }

  private createViewerPeer(): void {
    // El visor solo responde: el transceptor de vídeo lo crea la oferta del host.
    if (!this.pc) this.createPeer()
  }

  private async startHosting(sessionId: string): Promise<void> {
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getDisplayMedia(CAPTURE_CONSTRAINTS)
    } catch (err) {
      console.error('[webrtc] getDisplayMedia', err)
      this.notice('error', 'No se pudo capturar la pantalla.')
      this.hangup()
      return
    }
    if (this.state.sessionId !== sessionId || this.state.role !== 'host') {
      stream.getTracks().forEach((t) => t.stop())
      return
    }
    this.localStream = stream

    const track = stream.getVideoTracks()[0]
    if (track) {
      track.contentHint = 'detail'
      track.onended = () => {
        if (this.localStream === stream) {
          this.notice('warning', 'La captura de pantalla se ha detenido.')
          this.hangup()
        }
      }
    }

    const pc = this.createPeer()
    for (const t of stream.getTracks()) pc.addTrack(t, stream)

    const offer = await pc.createOffer()
    await pc.setLocalDescription(offer)
    if (this.pc !== pc || !pc.localDescription) return
    this.client.send({ type: 'signal', sessionId, payload: { kind: 'offer', sdp: pc.localDescription.sdp } })
  }

  private async handleSignal(payload: SignalPayload): Promise<void> {
    const sessionId = this.state.sessionId
    if (!sessionId) return

    switch (payload.kind) {
      case 'offer': {
        if (this.state.role !== 'viewer') return
        if (!this.pc) this.createViewerPeer()
        const pc = this.pc
        if (!pc) return
        await pc.setRemoteDescription({ type: 'offer', sdp: payload.sdp })
        await this.flushPendingIce(pc)
        const answer = await pc.createAnswer()
        await pc.setLocalDescription(answer)
        if (this.pc !== pc || !pc.localDescription) return
        this.client.send({ type: 'signal', sessionId, payload: { kind: 'answer', sdp: pc.localDescription.sdp } })
        return
      }

      case 'answer': {
        const pc = this.pc
        if (this.state.role !== 'host' || !pc) return
        await pc.setRemoteDescription({ type: 'answer', sdp: payload.sdp })
        await this.flushPendingIce(pc)
        return
      }

      case 'ice': {
        const candidate: RTCIceCandidateInit = {
          candidate: payload.candidate.candidate,
          sdpMid: payload.candidate.sdpMid,
          sdpMLineIndex: payload.candidate.sdpMLineIndex,
          usernameFragment: payload.candidate.usernameFragment ?? null
        }
        const pc = this.pc
        if (pc && pc.remoteDescription) await pc.addIceCandidate(candidate)
        else this.pendingIce.push(candidate)
        return
      }
    }
  }

  private async flushPendingIce(pc: RTCPeerConnection): Promise<void> {
    const queued = this.pendingIce
    this.pendingIce = []
    for (const candidate of queued) {
      try {
        await pc.addIceCandidate(candidate)
      } catch (err) {
        console.warn('[webrtc] candidato ICE descartado', err)
      }
    }
  }

  // ----------------------------------------------------------------------
  // DataChannel
  // ----------------------------------------------------------------------

  private sendRaw(message: RemoteInputEvent | HostToViewerMessage): void {
    const channel = this.channel
    if (channel && channel.readyState === 'open') channel.send(JSON.stringify(message))
  }

  private sendControlState(): void {
    if (this.state.role !== 'host') return
    this.sendRaw({
      t: 'control-state',
      allowed: this.state.hostAllowsControl,
      available: this.localControlAvailable
    })
  }

  private onChannelMessage(event: MessageEvent): void {
    if (typeof event.data !== 'string') return
    let data: unknown
    try {
      data = JSON.parse(event.data)
    } catch {
      return
    }

    if (this.state.role === 'host') {
      if (!this.state.hostAllowsControl) return
      const input = parseRemoteInputEvent(data)
      if (input) window.remotozas.input.send(input)
      return
    }

    const control = parseHostToViewerMessage(data)
    if (control) {
      const wasAllowed = this.state.hostAllowsControl
      this.set({ hostAllowsControl: control.allowed, controlAvailable: control.available })
      if (this.state.phase === 'connected' && wasAllowed && !control.allowed) {
        this.notice('warning', 'El otro equipo ha desactivado el control remoto.')
      } else if (this.state.phase === 'connected' && !wasAllowed && control.allowed) {
        this.notice('info', 'El otro equipo ha permitido el control remoto.')
      }
    }
  }

  private onControlRevoked(): void {
    if (this.state.role !== 'host' || this.state.phase === 'idle') return
    this.set({ hostAllowsControl: false })
    this.sendControlState()
    this.notice('warning', 'Control remoto revocado con el atajo de emergencia.')
  }

  // ----------------------------------------------------------------------
  // Limpieza
  // ----------------------------------------------------------------------

  private teardown(kind: NoticeKind | null, text: string | null): void {
    const wasHost = this.state.role === 'host'

    if (this.channel) {
      this.channel.onopen = null
      this.channel.onmessage = null
      this.channel.close()
    }
    if (this.pc) {
      this.pc.onicecandidate = null
      this.pc.onconnectionstatechange = null
      this.pc.ontrack = null
      this.pc.close()
    }
    this.localStream?.getTracks().forEach((t) => t.stop())
    this.state.remoteStream?.getTracks().forEach((t) => t.stop())

    this.pc = null
    this.channel = null
    this.localStream = null
    this.pendingIce = []
    this.signalChain = Promise.resolve()

    if (wasHost) void window.remotozas.host.setSession(null)
    this.set(IDLE)
    if (kind && text) this.notice(kind, text)
  }
}

/** Hook React sobre `WebRTCSessionController`. */
export function useWebRTC(client: SignalingClient, onNotice: NoticeHandler) {
  const controller = useMemo(() => new WebRTCSessionController(client), [client])

  useEffect(() => {
    controller.attach()
    return () => controller.detach()
  }, [controller])

  useEffect(() => {
    controller.setNoticeHandler(onNotice)
  }, [controller, onNotice])

  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot)

  return {
    state,
    connect: (id: string) => controller.connect(id),
    accept: (allowControl: boolean) => controller.accept(allowControl),
    reject: () => controller.reject(),
    hangup: () => controller.hangup(),
    setHostControlAllowed: (allowed: boolean) => controller.setHostControlAllowed(allowed),
    setViewerControlEnabled: (enabled: boolean) => controller.setViewerControlEnabled(enabled),
    sendInput: (event: RemoteInputEvent) => controller.sendInput(event)
  }
}

export type WebRTCApi = ReturnType<typeof useWebRTC>
