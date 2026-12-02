import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { randomUUID } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import { WebSocketServer, WebSocket, type RawData } from 'ws'
import {
  isValidPeerId,
  normalizePeerId,
  parseClientMessage,
  type AccessMode,
  type ClientMessage,
  type ClientMessageType,
  type ErrorCode,
  type HangupReason,
  type ServerMessage
} from './protocol.js'

export interface Logger {
  info(message: string): void
  warn(message: string): void
  error(message: string): void
}

export const consoleLogger: Logger = {
  info: (m) => console.log(`[${new Date().toISOString()}] INFO  ${m}`),
  warn: (m) => console.warn(`[${new Date().toISOString()}] WARN  ${m}`),
  error: (m) => console.error(`[${new Date().toISOString()}] ERROR ${m}`)
}

export const silentLogger: Logger = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined
}

export interface SignalingServerOptions {
  /** Puerto TCP. 0 = puerto libre aleatorio (útil en tests). Por defecto 8080. */
  port?: number
  /** Interfaz de escucha. Por defecto 0.0.0.0. */
  host?: string
  /** Tiempo máximo para que el host acepte/rechace una solicitud. Por defecto 30 s. */
  requestTimeoutMs?: number
  /** Intervalo de ping para detectar conexiones muertas. Por defecto 15 s. */
  heartbeatIntervalMs?: number
  /** Tamaño máximo de un mensaje WebSocket en bytes. Por defecto 256 KiB. */
  maxPayloadBytes?: number
  logger?: Logger
}

export interface SignalingStats {
  clients: number
  registered: number
  sessions: { pending: number; active: number }
  uptimeSeconds: number
}

export interface SignalingServer {
  readonly port: number
  readonly host: string
  stats(): SignalingStats
  close(): Promise<void>
}

interface Client {
  ws: WebSocket
  /** ID de 9 dígitos una vez registrado. */
  id: string | null
  name: string | undefined
  alive: boolean
  /** Sesión (pendiente o activa) en la que participa. Un cliente solo puede estar en una. */
  sessionId: string | null
  remoteAddress: string
}

interface Session {
  id: string
  /** Cliente que solicita ver/controlar (A). */
  requester: Client
  /** Cliente que comparte su pantalla (B). */
  host: Client
  state: 'pending' | 'active'
  mode: AccessMode
  timeout: NodeJS.Timeout | null
}

export async function startSignalingServer(options: SignalingServerOptions = {}): Promise<SignalingServer> {
  const host = options.host ?? '0.0.0.0'
  const requestTimeoutMs = options.requestTimeoutMs ?? 30_000
  const heartbeatIntervalMs = options.heartbeatIntervalMs ?? 15_000
  const maxPayload = options.maxPayloadBytes ?? 256 * 1024
  const log = options.logger ?? consoleLogger
  const startedAt = Date.now()

  const clients = new Set<Client>()
  const clientsById = new Map<string, Client>()
  const sessions = new Map<string, Session>()

  // ------------------------------------------------------------------------
  // Utilidades de envío
  // ------------------------------------------------------------------------

  function send(client: Client, message: ServerMessage): void {
    if (client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(JSON.stringify(message))
    }
  }

  function sendError(client: Client, code: ErrorCode, message: string, requestType?: ClientMessageType): void {
    const payload: Extract<ServerMessage, { type: 'error' }> = { type: 'error', code, message }
    if (requestType) payload.requestType = requestType
    send(client, payload)
  }

  function label(client: Client): string {
    return client.id ?? `anónimo@${client.remoteAddress}`
  }

  function otherParty(session: Session, client: Client): Client {
    return session.requester === client ? session.host : session.requester
  }

  /** Elimina la sesión y libera a ambos participantes. No notifica a nadie. */
  function destroySession(session: Session): void {
    if (session.timeout) clearTimeout(session.timeout)
    session.timeout = null
    sessions.delete(session.id)
    if (session.requester.sessionId === session.id) session.requester.sessionId = null
    if (session.host.sessionId === session.id) session.host.sessionId = null
  }

  /** Busca la sesión indicada y comprueba que el cliente participa en ella. */
  function sessionFor(client: Client, sessionId: string): Session | null {
    const session = sessions.get(sessionId)
    if (!session) return null
    if (session.requester !== client && session.host !== client) return null
    return session
  }

  // ------------------------------------------------------------------------
  // Manejadores de mensajes
  // ------------------------------------------------------------------------

  function handleRegister(client: Client, msg: Extract<ClientMessage, { type: 'register' }>): void {
    const id = normalizePeerId(msg.id)
    if (!isValidPeerId(id)) {
      sendError(client, 'INVALID_ID', 'El ID debe tener exactamente 9 dígitos.', msg.type)
      return
    }
    if (client.id !== null) {
      if (client.id === id) {
        client.name = msg.name
        send(client, { type: 'registered', id })
      } else {
        sendError(client, 'ALREADY_REGISTERED', `Esta conexión ya está registrada como ${client.id}.`, msg.type)
      }
      return
    }
    const existing = clientsById.get(id)
    if (existing && existing !== client) {
      sendError(client, 'ID_IN_USE', `El ID ${id} ya está en uso por otra conexión.`, msg.type)
      return
    }

    client.id = id
    client.name = msg.name
    clientsById.set(id, client)
    log.info(`Registrado ${id}${msg.name ? ` (${msg.name})` : ''} desde ${client.remoteAddress}`)
    send(client, { type: 'registered', id })
  }

  function handleConnectRequest(client: Client, msg: Extract<ClientMessage, { type: 'connect-request' }>): void {
    if (client.id === null) {
      sendError(client, 'NOT_REGISTERED', 'Debes registrarte antes de conectar.', msg.type)
      return
    }
    const targetId = normalizePeerId(msg.targetId)
    if (!isValidPeerId(targetId)) {
      sendError(client, 'INVALID_ID', 'El ID remoto debe tener exactamente 9 dígitos.', msg.type)
      return
    }
    if (targetId === client.id) {
      sendError(client, 'SELF_CONNECT', 'No puedes conectarte a tu propio puesto.', msg.type)
      return
    }
    if (client.sessionId !== null) {
      sendError(client, 'BUSY', 'Ya tienes una sesión o solicitud en curso.', msg.type)
      return
    }
    const target = clientsById.get(targetId)
    if (!target) {
      sendError(client, 'PEER_OFFLINE', `El puesto ${targetId} no está conectado.`, msg.type)
      return
    }
    if (target.sessionId !== null) {
      sendError(client, 'PEER_BUSY', `El puesto ${targetId} está ocupado en otra sesión.`, msg.type)
      return
    }

    const session: Session = {
      id: randomUUID(),
      requester: client,
      host: target,
      state: 'pending',
      mode: msg.mode ?? 'attended',
      timeout: null
    }
    session.timeout = setTimeout(() => {
      if (!sessions.has(session.id) || session.state !== 'pending') return
      log.info(`Solicitud ${client.id} → ${targetId} expirada`)
      destroySession(session)
      send(session.requester, {
        type: 'request-rejected',
        sessionId: session.id,
        peerId: targetId,
        reason: 'timeout'
      })
      send(session.host, {
        type: 'peer-hangup',
        sessionId: session.id,
        peerId: client.id ?? '',
        reason: 'timeout'
      })
    }, requestTimeoutMs)

    sessions.set(session.id, session)
    client.sessionId = session.id
    target.sessionId = session.id

    log.info(`Solicitud ${client.id} → ${targetId} (sesión ${session.id}, ${session.mode})`)
    send(client, { type: 'request-sent', sessionId: session.id, targetId })
    const incoming: Extract<ServerMessage, { type: 'incoming-request' }> = {
      type: 'incoming-request',
      sessionId: session.id,
      fromId: client.id,
      mode: session.mode
    }
    if (client.name) incoming.fromName = client.name
    send(target, incoming)
  }

  function handleConnectResponse(client: Client, msg: Extract<ClientMessage, { type: 'connect-response' }>): void {
    const session = sessions.get(msg.sessionId)
    if (!session || session.host !== client || session.state !== 'pending') {
      sendError(client, 'UNKNOWN_SESSION', 'No hay ninguna solicitud pendiente con ese identificador.', msg.type)
      return
    }
    if (session.timeout) clearTimeout(session.timeout)
    session.timeout = null

    const requesterId = session.requester.id ?? ''
    const hostId = session.host.id ?? ''

    if (msg.accepted) {
      session.state = 'active'
      log.info(`Sesión ${session.id} aceptada (${requesterId} ⇄ ${hostId})`)
      send(session.requester, { type: 'request-accepted', sessionId: session.id, peerId: hostId })
      send(session.host, { type: 'session-started', sessionId: session.id, peerId: requesterId })
    } else {
      log.info(`Sesión ${session.id} rechazada por ${hostId}`)
      destroySession(session)
      send(session.requester, {
        type: 'request-rejected',
        sessionId: session.id,
        peerId: hostId,
        reason: 'rejected'
      })
    }
  }

  function handleSignal(client: Client, msg: Extract<ClientMessage, { type: 'signal' }>): void {
    const session = sessionFor(client, msg.sessionId)
    if (!session || session.state !== 'active') {
      sendError(client, 'UNKNOWN_SESSION', 'La sesión no existe o todavía no está activa.', msg.type)
      return
    }
    send(otherParty(session, client), {
      type: 'signal',
      sessionId: session.id,
      fromId: client.id ?? '',
      payload: msg.payload
    })
  }

  function handleHangup(client: Client, msg: Extract<ClientMessage, { type: 'hangup' }>): void {
    const session = sessionFor(client, msg.sessionId)
    if (!session) {
      sendError(client, 'UNKNOWN_SESSION', 'La sesión no existe.', msg.type)
      return
    }
    const reason: HangupReason = session.state === 'pending' && session.requester === client ? 'cancelled' : 'hangup'
    endSessionWithNotice(session, client, reason)
  }

  /** Termina la sesión y avisa al otro extremo de que `leaver` se ha ido. */
  function endSessionWithNotice(session: Session, leaver: Client, reason: HangupReason): void {
    const other = otherParty(session, leaver)
    log.info(`Sesión ${session.id} finalizada por ${label(leaver)} (${reason})`)
    destroySession(session)

    if (session.state === 'pending' && other === session.requester) {
      // El host se fue antes de responder: para el solicitante equivale a un rechazo.
      send(other, {
        type: 'request-rejected',
        sessionId: session.id,
        peerId: leaver.id ?? '',
        reason: 'rejected'
      })
    } else {
      send(other, { type: 'peer-hangup', sessionId: session.id, peerId: leaver.id ?? '', reason })
    }
  }

  function handleMessage(client: Client, msg: ClientMessage): void {
    switch (msg.type) {
      case 'register':
        handleRegister(client, msg)
        break
      case 'connect-request':
        handleConnectRequest(client, msg)
        break
      case 'connect-response':
        handleConnectResponse(client, msg)
        break
      case 'signal':
        handleSignal(client, msg)
        break
      case 'hangup':
        handleHangup(client, msg)
        break
    }
  }

  function handleDisconnect(client: Client): void {
    if (!clients.has(client)) return
    clients.delete(client)

    if (client.sessionId !== null) {
      const session = sessions.get(client.sessionId)
      if (session) endSessionWithNotice(session, client, 'disconnected')
    }
    if (client.id !== null && clientsById.get(client.id) === client) {
      clientsById.delete(client.id)
    }
    log.info(`Desconectado ${label(client)}`)
  }

  // ------------------------------------------------------------------------
  // HTTP (health check) + WebSocket
  // ------------------------------------------------------------------------

  function stats(): SignalingStats {
    let pending = 0
    let active = 0
    for (const s of sessions.values()) {
      if (s.state === 'pending') pending++
      else active++
    }
    return {
      clients: clients.size,
      registered: clientsById.size,
      sessions: { pending, active },
      uptimeSeconds: Math.round((Date.now() - startedAt) / 1000)
    }
  }

  function handleHttp(req: IncomingMessage, res: ServerResponse): void {
    const path = (req.url ?? '/').split('?')[0]
    if (req.method === 'GET' && (path === '/health' || path === '/')) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ ok: true, service: 'remotozas-signaling', ...stats() }))
      return
    }
    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify({ ok: false, error: 'not_found' }))
  }

  const httpServer = createServer(handleHttp)
  const wss = new WebSocketServer({ server: httpServer, maxPayload })

  wss.on('connection', (ws, req) => {
    const client: Client = {
      ws,
      id: null,
      name: undefined,
      alive: true,
      sessionId: null,
      remoteAddress: req.socket.remoteAddress ?? 'desconocido'
    }
    clients.add(client)

    ws.on('pong', () => {
      client.alive = true
    })

    ws.on('message', (data: RawData, isBinary: boolean) => {
      client.alive = true
      if (isBinary) {
        sendError(client, 'INVALID_MESSAGE', 'Solo se aceptan mensajes de texto JSON.')
        return
      }
      const text = Array.isArray(data) ? Buffer.concat(data).toString('utf8') : data.toString()
      const msg = parseClientMessage(text)
      if (!msg) {
        sendError(client, 'INVALID_MESSAGE', 'Mensaje con formato inválido.')
        return
      }
      try {
        handleMessage(client, msg)
      } catch (err) {
        log.error(`Error procesando '${msg.type}' de ${label(client)}: ${(err as Error).stack ?? String(err)}`)
      }
    })

    ws.on('close', () => handleDisconnect(client))
    ws.on('error', (err) => {
      log.warn(`Error de socket con ${label(client)}: ${err.message}`)
    })
  })

  const heartbeat = setInterval(() => {
    for (const client of clients) {
      if (!client.alive) {
        log.warn(`Sin respuesta a ping: ${label(client)}, cerrando conexión`)
        client.ws.terminate()
        handleDisconnect(client)
        continue
      }
      client.alive = false
      try {
        client.ws.ping()
      } catch {
        client.ws.terminate()
        handleDisconnect(client)
      }
    }
  }, heartbeatIntervalMs)
  heartbeat.unref()

  await new Promise<void>((resolve, reject) => {
    const onError = (err: Error): void => reject(err)
    httpServer.once('error', onError)
    httpServer.listen(options.port ?? 8080, host, () => {
      httpServer.off('error', onError)
      resolve()
    })
  })

  const address = httpServer.address() as AddressInfo
  log.info(`Servidor de señalización RemotoZAS escuchando en ws://${host}:${address.port}`)

  let closed = false

  return {
    port: address.port,
    host,
    stats,
    async close(): Promise<void> {
      if (closed) return
      closed = true
      clearInterval(heartbeat)
      for (const session of [...sessions.values()]) destroySession(session)
      for (const client of clients) client.ws.terminate()
      clients.clear()
      clientsById.clear()
      await new Promise<void>((resolve) => wss.close(() => resolve()))
      await new Promise<void>((resolve, reject) =>
        httpServer.close((err) => (err ? reject(err) : resolve()))
      )
      log.info('Servidor de señalización detenido')
    }
  }
}
