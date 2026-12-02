import { useEffect, useMemo, useSyncExternalStore } from 'react'
import {
  QUALITY_SETTINGS,
  parseHostMessage,
  parseViewerControl,
  type AuthFailureReason,
  type HostToViewerMessage,
  type QualityPreset,
  type RemoteScreen,
  type ViewerToHostControl
} from '@shared/channel'
import type { TransferInfo } from '@shared/files'
import { isInputMessage, parseRemoteInputEvent, type RemoteInputEvent } from '@shared/input'
import {
  ERROR_MESSAGES,
  formatPeerId,
  isValidPeerId,
  normalizePeerId,
  type AccessMode,
  type HangupReason,
  type ServerMessage,
  type SignalPayload
} from '@shared/signaling'
import { FileTransferManager } from '../lib/file-transfer'
import { CAPTURE_CONSTRAINTS, ICE_SERVERS, INPUT_CHANNEL_ID, INPUT_CHANNEL_LABEL } from '../lib/rtc-config'
import { StatsSampler, type SessionStats } from '../lib/rtc-stats'
import type { SignalingClient } from '../lib/signaling-client'

export type SessionPhase = 'idle' | 'requesting' | 'incoming' | 'connecting' | 'connected'
export type SessionRole = 'viewer' | 'host'

export interface SessionState {
  phase: SessionPhase
  role: SessionRole | null
  sessionId: string | null
  peerId: string | null
  peerName: string | null
  /** Modo de acceso de la sesión. */
  mode: AccessMode
  /** Se pidió acceso desatendido pero el host no lo tiene activado (se muestra el aviso normal). */
  unattendedUnavailable: boolean
  /** Visor: esperando el resultado de la contraseña. Host: esperando la contraseña del visor. */
  awaitingAuth: boolean
  /** Vídeo del escritorio remoto (solo visor). */
  remoteStream: MediaStream | null
  /** El usuario del host permite el control. */
  hostAllowsControl: boolean
  /** El host tiene motor de entrada nativo (nut-js/robotjs). */
  controlAvailable: boolean
  /** El host puede generar Ctrl+Alt+Supr real. */
  sasAvailable: boolean
  /** El visor ha activado el envío de ratón/teclado. */
  viewerControlEnabled: boolean
  /** El visor ha activado el portapapeles compartido. */
  clipboardSync: boolean
  /** Pantallas del host y la que se está transmitiendo. */
  screens: RemoteScreen[]
  activeScreenId: string | null
  quality: QualityPreset
  transfers: TransferInfo[]
  stats: SessionStats | null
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
  mode: 'attended',
  unattendedUnavailable: false,
  awaitingAuth: false,
  remoteStream: null,
  hostAllowsControl: false,
  controlAvailable: false,
  sasAvailable: false,
  viewerControlEnabled: true,
  clipboardSync: true,
  screens: [],
  activeScreenId: null,
  quality: 'balanced',
  transfers: [],
  stats: null,
  connectionState: null
}

const HANGUP_TEXT: Record<HangupReason, string> = {
  hangup: 'El otro equipo ha finalizado la sesión.',
  cancelled: 'El otro equipo canceló la solicitud.',
  disconnected: 'El otro equipo se ha desconectado.',
  timeout: 'La solicitud ha caducado sin respuesta.'
}

const AUTH_FAILURE_TEXT: Record<AuthFailureReason, string> = {
  invalid: 'Contraseña incorrecta.',
  locked: 'El equipo remoto ha bloqueado el acceso desatendido temporalmente por intentos fallidos.',
  disabled: 'El equipo remoto no tiene activado el acceso desatendido.',
  timeout: 'El equipo remoto no recibió la contraseña a tiempo.'
}

const FILES_CHANNEL_LABEL = 'files'
const FILES_CHANNEL_ID = 1
/** Tiempo que el host espera la contraseña de una sesión desatendida. */
const AUTH_TIMEOUT_MS = 20_000
const STATS_INTERVAL_MS = 1_000

/**
 * Máquina de estados de una sesión remota (visor o host).
 *
 *  Visor (A): idle → requesting → connecting → connected
 *  Host  (B): idle → incoming → connecting → connected        (atendida: el usuario acepta)
 *             idle → connecting (esperando contraseña) → connected  (desatendida)
 *
 * El host crea la oferta SDP con un transceptor de vídeo "vacío" y solo pone la
 * pantalla en él (`replaceTrack`) cuando la sesión está autorizada. Así el cambio
 * de monitor y la calidad se aplican sin renegociar.
 */
export class WebRTCSessionController {
  private state: SessionState = IDLE
  private readonly listeners = new Set<() => void>()
  private noticeHandler: NoticeHandler = () => undefined

  private pc: RTCPeerConnection | null = null
  private channel: RTCDataChannel | null = null
  private files: FileTransferManager | null = null
  private videoSender: RTCRtpSender | null = null
  private captureTrack: MediaStreamTrack | null = null
  private pendingIce: RTCIceCandidateInit[] = []
  private signalChain: Promise<void> = Promise.resolve()
  /** El visor canceló antes de recibir `request-sent` (aún sin sessionId). */
  private cancelPending = false
  /** Visor: contraseña para el acceso desatendido (se envía al abrir el canal y se borra). */
  private pendingPassword: string | null = null
  /** Host: la sesión ya está autorizada (aceptada o contraseña válida). */
  private authorized = false
  private authAttempted = false
  private authTimer: number | null = null
  private statsTimer: number | null = null
  private readonly statsSampler = new StatsSampler()
  private clipboardWatching = false
  private localCaps = { available: false, sas: false }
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
    this.detachFns.push(window.remotozas.clipboard.onChange((text) => this.onLocalClipboard(text)))
    void window.remotozas.input.getCapabilities().then((caps) => {
      this.localCaps = { available: caps.available, sas: caps.sas }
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
    this.syncClipboardWatching()
  }

  private notice(kind: NoticeKind, text: string): void {
    this.noticeHandler(kind, text)
  }

  // ----------------------------------------------------------------------
  // Acciones del usuario
  // ----------------------------------------------------------------------

  /** Visor: solicita conectarse. Con contraseña se pide acceso desatendido. */
  connect(rawId: string, password?: string): boolean {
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
    const mode: AccessMode = password ? 'unattended' : 'attended'
    if (!this.client.send({ type: 'connect-request', targetId, mode })) {
      this.notice('error', 'No hay conexión con el servidor de señalización.')
      return false
    }
    this.cancelPending = false
    this.pendingPassword = password ?? null
    this.set({ ...IDLE, phase: 'requesting', role: 'viewer', peerId: targetId, mode })
    return true
  }

  /** Host: acepta la solicitud entrante (sesión atendida). */
  async accept(allowControl: boolean): Promise<void> {
    const { phase, role, sessionId, peerId } = this.state
    if (phase !== 'incoming' || role !== 'host' || !sessionId || !peerId) return

    const allow = allowControl && this.localCaps.available
    // El main solo entregará la pantalla si la sesión está registrada antes de capturar.
    await window.remotozas.host.setSession({ sessionId, peerId, allowControl: allow })

    if (this.state.phase !== 'incoming' || this.state.sessionId !== sessionId) {
      await window.remotozas.host.setSession(null)
      return
    }
    this.authorized = true
    this.set({
      phase: 'connecting',
      mode: 'attended',
      hostAllowsControl: allow,
      controlAvailable: this.localCaps.available,
      sasAvailable: this.localCaps.sas
    })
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
    const allow = allowed && this.localCaps.available
    await window.remotozas.host.setControlAllowed(allow)
    this.set({ hostAllowsControl: allow })
    if (this.files) this.files.acceptIncoming = this.authorized && allow
    this.sendControlState()
  }

  /** Visor: activa/desactiva el envío de ratón y teclado. */
  setViewerControlEnabled(enabled: boolean): void {
    if (this.state.role !== 'viewer') return
    if (!enabled) this.sendRaw({ t: 'release-all' })
    this.set({ viewerControlEnabled: enabled })
  }

  /** Visor: activa/desactiva el portapapeles compartido. */
  setClipboardSync(enabled: boolean): void {
    if (this.state.role !== 'viewer') return
    this.set({ clipboardSync: enabled })
  }

  /** Visor: envía un evento de entrada al host si el control está permitido. */
  sendInput(event: RemoteInputEvent): void {
    if (!this.canControl()) return
    this.sendRaw(event)
  }

  /** Visor: pide al host que transmita otra pantalla. */
  selectScreen(id: string): void {
    if (this.state.role !== 'viewer' || this.state.phase !== 'connected') return
    this.sendRaw({ t: 'select-screen', id })
  }

  /** Visor: cambia el perfil de calidad/fluidez. */
  setQuality(preset: QualityPreset): void {
    if (this.state.role !== 'viewer' || this.state.phase !== 'connected') return
    this.sendRaw({ t: 'quality', preset })
  }

  /** Cualquier rol: envía archivos al otro equipo. */
  sendFiles(files: File[]): void {
    if (!this.files || this.state.phase !== 'connected' || files.length === 0) return
    if (this.state.role === 'host' && !this.authorized) return
    this.files.send(files)
  }

  cancelTransfer(id: string): void {
    this.files?.cancel(id)
  }

  clearTransfers(): void {
    this.files?.clearFinished()
  }

  private canControl(): boolean {
    const s = this.state
    return (
      s.role === 'viewer' &&
      s.phase === 'connected' &&
      !s.awaitingAuth &&
      s.viewerControlEnabled &&
      s.hostAllowsControl &&
      s.controlAvailable
    )
  }

  // ----------------------------------------------------------------------
  // Mensajes del servidor de señalización
  // ----------------------------------------------------------------------

  private onServerMessage(message: ServerMessage): void {
    const s = this.state

    switch (message.type) {
      case 'request-sent': {
        if (s.role !== 'viewer' || s.phase !== 'requesting' || s.peerId !== message.targetId) {
          if (this.cancelPending) this.client.send({ type: 'hangup', sessionId: message.sessionId })
          this.cancelPending = false
          return
        }
        this.set({ sessionId: message.sessionId })
        return
      }

      case 'error': {
        if (message.requestType === 'connect-request' && s.phase === 'requesting') {
          this.pendingPassword = null
          this.set(IDLE)
          this.notice('error', ERROR_MESSAGES[message.code] ?? message.message)
        } else if (message.requestType !== 'register') {
          this.notice('warning', ERROR_MESSAGES[message.code] ?? message.message)
        }
        return
      }

      case 'request-rejected': {
        if (s.sessionId !== message.sessionId) return
        this.pendingPassword = null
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
        this.set({ phase: 'connecting', awaitingAuth: this.pendingPassword !== null })
        if (!this.pc) this.createPeer()
        return
      }

      case 'incoming-request': {
        if (s.phase !== 'idle') {
          this.client.send({ type: 'connect-response', sessionId: message.sessionId, accepted: false })
          return
        }
        void this.onIncomingRequest(message)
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

  private async onIncomingRequest(message: Extract<ServerMessage, { type: 'incoming-request' }>): Promise<void> {
    const base: Partial<SessionState> = {
      ...IDLE,
      role: 'host',
      sessionId: message.sessionId,
      peerId: message.fromId,
      peerName: message.fromName ?? null,
      controlAvailable: this.localCaps.available,
      sasAvailable: this.localCaps.sas
    }
    this.authorized = false
    this.authAttempted = false

    if (message.mode === 'unattended') {
      // Reserva el estado antes de la llamada asíncrona para rechazar otras solicitudes.
      this.set({ ...base, phase: 'connecting', mode: 'unattended', awaitingAuth: true })
      const status = await window.remotozas.unattended.getStatus().catch(() => null)
      if (this.state.sessionId !== message.sessionId) return
      if (status?.enabled) {
        this.client.send({ type: 'connect-response', sessionId: message.sessionId, accepted: true })
        return
      }
      // Sin acceso desatendido: se pregunta al usuario como en una sesión normal.
      this.set({ ...base, phase: 'incoming', mode: 'attended', unattendedUnavailable: true })
      window.remotozas.window.requestAttention()
      return
    }

    this.set({ ...base, phase: 'incoming', mode: 'attended' })
    window.remotozas.window.requestAttention()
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
        if (this.state.role === 'viewer') this.startStats()
        if (this.state.role === 'host') void this.applyQuality(this.state.quality)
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

    const channel = pc.createDataChannel(INPUT_CHANNEL_LABEL, { negotiated: true, id: INPUT_CHANNEL_ID, ordered: true })
    channel.onopen = () => this.onChannelOpen()
    channel.onmessage = (event: MessageEvent) => this.onChannelMessage(event)

    const filesChannel = pc.createDataChannel(FILES_CHANNEL_LABEL, { negotiated: true, id: FILES_CHANNEL_ID, ordered: true })
    const files = new FileTransferManager(
      filesChannel,
      (transfers) => this.set({ transfers }),
      (kind, text) => this.notice(kind, text)
    )
    // El visor acepta archivos del host; el host, solo con la sesión autorizada y el control permitido.
    files.acceptIncoming = this.state.role === 'viewer' || (this.authorized && this.state.hostAllowsControl)

    this.pc = pc
    this.channel = channel
    this.files = files
    this.pendingIce = []
    return pc
  }

  private async startHosting(sessionId: string): Promise<void> {
    const pc = this.createPeer()
    // Transceptor sin pista: la pantalla se añade con replaceTrack al autorizar.
    const transceiver = pc.addTransceiver('video', { direction: 'sendonly', streams: [new MediaStream()] })
    this.videoSender = transceiver.sender

    const offer = await pc.createOffer()
    await pc.setLocalDescription(offer)
    if (this.pc !== pc || !pc.localDescription) return
    this.client.send({ type: 'signal', sessionId, payload: { kind: 'offer', sdp: pc.localDescription.sdp } })

    if (this.authorized) {
      await this.startCapture()
    } else {
      this.authTimer = window.setTimeout(() => {
        if (this.state.sessionId !== sessionId || this.authorized) return
        this.sendRaw({ t: 'auth-result', ok: false, reason: 'timeout' })
        this.notice('warning', 'Sesión desatendida cancelada: no se recibió la contraseña.')
        window.setTimeout(() => this.hangup(), 200)
      }, AUTH_TIMEOUT_MS)
    }
  }

  /** Host: captura la pantalla seleccionada y la pone en el transceptor de vídeo. */
  private async startCapture(): Promise<boolean> {
    const sessionId = this.state.sessionId
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getDisplayMedia(CAPTURE_CONSTRAINTS)
    } catch (err) {
      console.error('[webrtc] getDisplayMedia', err)
      this.notice('error', 'No se pudo capturar la pantalla.')
      this.hangup()
      return false
    }
    const track = stream.getVideoTracks()[0]
    if (!track || this.state.sessionId !== sessionId || this.state.role !== 'host' || !this.videoSender) {
      stream.getTracks().forEach((t) => t.stop())
      return false
    }

    const previous = this.captureTrack
    this.captureTrack = track
    track.onended = () => {
      if (this.captureTrack === track) {
        this.notice('warning', 'La captura de pantalla se ha detenido.')
        this.hangup()
      }
    }
    await this.videoSender.replaceTrack(track)
    if (previous) {
      previous.onended = null
      previous.stop()
    }
    await this.applyQuality(this.state.quality)
    await this.sendScreens()
    return true
  }

  private async applyQuality(preset: QualityPreset): Promise<void> {
    const settings = QUALITY_SETTINGS[preset]
    this.set({ quality: preset })
    const track = this.captureTrack
    if (track) {
      track.contentHint = settings.contentHint
      await track
        .applyConstraints({ frameRate: { ideal: settings.maxFramerate, max: settings.maxFramerate } })
        .catch((err: unknown) => console.warn('[webrtc] applyConstraints', err))
    }
    const sender = this.videoSender
    if (sender) {
      const params = sender.getParameters()
      const encoding = params.encodings?.[0]
      if (encoding) {
        encoding.maxBitrate = settings.maxBitrate
        encoding.maxFramerate = settings.maxFramerate
        encoding.scaleResolutionDownBy = settings.scaleResolutionDownBy
        params.degradationPreference = settings.degradationPreference
        await sender.setParameters(params).catch((err: unknown) => console.warn('[webrtc] setParameters', err))
      }
    }
    this.sendRaw({ t: 'quality-applied', preset })
  }

  private async sendScreens(): Promise<void> {
    if (this.state.role !== 'host' || !this.authorized) return
    const sources = await window.remotozas.screen.listSources().catch(() => [])
    const screens: RemoteScreen[] = sources.map((s) => ({
      id: s.id,
      name: s.name,
      width: s.width,
      height: s.height,
      isPrimary: s.isPrimary
    }))
    const activeId = sources.find((s) => s.selected)?.id ?? null
    this.set({ screens, activeScreenId: activeId })
    this.sendRaw({ t: 'screens', screens, activeId })
  }

  private async handleSignal(payload: SignalPayload): Promise<void> {
    const sessionId = this.state.sessionId
    if (!sessionId) return

    switch (payload.kind) {
      case 'offer': {
        if (this.state.role !== 'viewer') return
        if (!this.pc) this.createPeer()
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
  // DataChannel de control
  // ----------------------------------------------------------------------

  private sendRaw(message: RemoteInputEvent | ViewerToHostControl | HostToViewerMessage): void {
    const channel = this.channel
    if (channel && channel.readyState === 'open') channel.send(JSON.stringify(message))
  }

  private onChannelOpen(): void {
    if (this.state.role === 'host') {
      this.sendControlState()
      void this.sendScreens()
      this.sendRaw({ t: 'quality-applied', preset: this.state.quality })
    } else if (this.pendingPassword !== null) {
      this.sendRaw({ t: 'auth', password: this.pendingPassword })
      this.pendingPassword = null
    }
  }

  private sendControlState(): void {
    if (this.state.role !== 'host') return
    this.sendRaw({
      t: 'control-state',
      allowed: this.authorized && this.state.hostAllowsControl,
      available: this.localCaps.available,
      sas: this.localCaps.sas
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
    if (this.state.role === 'host') this.onHostChannelMessage(data)
    else this.onViewerChannelMessage(data)
  }

  private onHostChannelMessage(data: unknown): void {
    if (isInputMessage(data)) {
      if (!this.authorized || !this.state.hostAllowsControl) return
      const input = parseRemoteInputEvent(data)
      if (input) window.remotozas.input.send(input)
      return
    }
    const msg = parseViewerControl(data)
    if (!msg) return

    switch (msg.t) {
      case 'auth':
        void this.onAuthAttempt(msg.password)
        return
      case 'clipboard':
        if (this.authorized && this.state.hostAllowsControl) void window.remotozas.clipboard.writeText(msg.text)
        return
      case 'select-screen':
        if (this.authorized) void this.switchScreen(msg.id)
        return
      case 'quality':
        if (this.authorized) void this.applyQuality(msg.preset)
        return
    }
  }

  private async onAuthAttempt(password: string): Promise<void> {
    const { sessionId, peerId, mode } = this.state
    // Un único intento por sesión; solo en sesiones desatendidas pendientes de autorizar.
    if (mode !== 'unattended' || this.authorized || this.authAttempted || !sessionId || !peerId) return
    this.authAttempted = true
    if (this.authTimer !== null) {
      window.clearTimeout(this.authTimer)
      this.authTimer = null
    }

    const result = await window.remotozas.unattended.verify(peerId, password)
    if (this.state.sessionId !== sessionId) return

    if (!result.ok) {
      this.sendRaw({ t: 'auth-result', ok: false, ...(result.reason ? { reason: result.reason } : {}) })
      this.notice('warning', `Intento de acceso desatendido de ${formatPeerId(peerId)} rechazado.`)
      window.setTimeout(() => this.hangup(), 300)
      return
    }

    const allow = result.allowControl && this.localCaps.available
    await window.remotozas.host.setSession({ sessionId, peerId, allowControl: allow })
    this.authorized = true
    this.set({ awaitingAuth: false, hostAllowsControl: allow })
    if (this.files) this.files.acceptIncoming = allow
    this.sendRaw({ t: 'auth-result', ok: true })
    this.sendControlState()
    this.notice('info', `Sesión desatendida iniciada por ${formatPeerId(peerId)}.`)
    await this.startCapture()
  }

  private async switchScreen(id: string): Promise<void> {
    const selected = await window.remotozas.screen.selectSource(id)
    if (!selected) return
    if (await this.startCapture()) {
      this.notice('info', `Compartiendo ${selected.name}.`)
    }
  }

  private onViewerChannelMessage(data: unknown): void {
    const msg = parseHostMessage(data)
    if (!msg) return

    switch (msg.t) {
      case 'control-state': {
        const wasAllowed = this.state.hostAllowsControl
        this.set({ hostAllowsControl: msg.allowed, controlAvailable: msg.available, sasAvailable: msg.sas })
        if (this.state.phase === 'connected' && !this.state.awaitingAuth) {
          if (wasAllowed && !msg.allowed) this.notice('warning', 'El otro equipo ha desactivado el control remoto.')
          else if (!wasAllowed && msg.allowed) this.notice('info', 'El otro equipo ha permitido el control remoto.')
        }
        return
      }
      case 'auth-result':
        if (msg.ok) {
          this.set({ awaitingAuth: false })
          this.notice('success', 'Acceso desatendido concedido.')
        } else {
          this.notice('error', AUTH_FAILURE_TEXT[msg.reason ?? 'invalid'])
          this.hangup()
        }
        return
      case 'screens':
        this.set({ screens: msg.screens, activeScreenId: msg.activeId })
        return
      case 'clipboard':
        if (this.state.clipboardSync) void window.remotozas.clipboard.writeText(msg.text)
        return
      case 'quality-applied':
        this.set({ quality: msg.preset })
        return
    }
  }

  private onControlRevoked(): void {
    if (this.state.role !== 'host' || this.state.phase === 'idle') return
    this.set({ hostAllowsControl: false })
    if (this.files) this.files.acceptIncoming = false
    this.sendControlState()
    this.notice('warning', 'Control remoto revocado con el atajo de emergencia.')
  }

  // ----------------------------------------------------------------------
  // Portapapeles compartido
  // ----------------------------------------------------------------------

  /** El portapapeles se comparte solo en sesiones conectadas con control permitido. */
  private clipboardActive(): boolean {
    const s = this.state
    if (s.phase !== 'connected' || s.awaitingAuth || !s.hostAllowsControl) return false
    return s.role === 'host' ? this.authorized : s.clipboardSync
  }

  private syncClipboardWatching(): void {
    const want = this.clipboardActive()
    if (want === this.clipboardWatching) return
    this.clipboardWatching = want
    void window.remotozas.clipboard.setWatching(want)
  }

  private onLocalClipboard(text: string): void {
    if (this.clipboardActive()) this.sendRaw({ t: 'clipboard', text })
  }

  // ----------------------------------------------------------------------
  // Estadísticas (visor)
  // ----------------------------------------------------------------------

  private startStats(): void {
    if (this.statsTimer !== null) return
    this.statsTimer = window.setInterval(() => {
      const pc = this.pc
      if (!pc) return
      this.statsSampler
        .sample(pc)
        .then((stats) => {
          if (this.pc === pc) this.set({ stats })
        })
        .catch(() => undefined)
    }, STATS_INTERVAL_MS)
  }

  // ----------------------------------------------------------------------
  // Limpieza
  // ----------------------------------------------------------------------

  private teardown(kind: NoticeKind | null, text: string | null): void {
    const wasHost = this.state.role === 'host'

    if (this.authTimer !== null) window.clearTimeout(this.authTimer)
    if (this.statsTimer !== null) window.clearInterval(this.statsTimer)
    this.authTimer = null
    this.statsTimer = null

    this.files?.dispose()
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
    if (this.captureTrack) {
      this.captureTrack.onended = null
      this.captureTrack.stop()
    }
    this.state.remoteStream?.getTracks().forEach((t) => t.stop())

    this.pc = null
    this.channel = null
    this.files = null
    this.videoSender = null
    this.captureTrack = null
    this.pendingIce = []
    this.pendingPassword = null
    this.authorized = false
    this.authAttempted = false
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
    connect: (id: string, password?: string) => controller.connect(id, password),
    accept: (allowControl: boolean) => controller.accept(allowControl),
    reject: () => controller.reject(),
    hangup: () => controller.hangup(),
    setHostControlAllowed: (allowed: boolean) => controller.setHostControlAllowed(allowed),
    setViewerControlEnabled: (enabled: boolean) => controller.setViewerControlEnabled(enabled),
    setClipboardSync: (enabled: boolean) => controller.setClipboardSync(enabled),
    sendInput: (event: RemoteInputEvent) => controller.sendInput(event),
    selectScreen: (id: string) => controller.selectScreen(id),
    setQuality: (preset: QualityPreset) => controller.setQuality(preset),
    sendFiles: (files: File[]) => controller.sendFiles(files),
    cancelTransfer: (id: string) => controller.cancelTransfer(id),
    clearTransfers: () => controller.clearTransfers()
  }
}

export type WebRTCApi = ReturnType<typeof useWebRTC>
