import { describe, it, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { WebSocket } from 'ws'
import { startSignalingServer, silentLogger, type SignalingServer } from '../src/signaling-server.js'
import { parseClientMessage, type ClientMessage, type ServerMessage, type ServerMessageType } from '../src/protocol.js'

type MessageOf<T extends ServerMessageType> = Extract<ServerMessage, { type: T }>

interface Waiter {
  type: ServerMessageType
  resolve: (msg: ServerMessage) => void
  reject: (err: Error) => void
  timer: NodeJS.Timeout
}

/** Cliente de prueba con cola de mensajes y espera tipada. */
class TestClient {
  private readonly queue: ServerMessage[] = []
  private readonly waiters: Waiter[] = []

  private constructor(readonly ws: WebSocket) {
    ws.on('message', (data) => {
      const msg = JSON.parse(data.toString()) as ServerMessage
      const index = this.waiters.findIndex((w) => w.type === msg.type)
      if (index >= 0) {
        const [waiter] = this.waiters.splice(index, 1)
        if (waiter) {
          clearTimeout(waiter.timer)
          waiter.resolve(msg)
        }
      } else {
        this.queue.push(msg)
      }
    })
  }

  static open(port: number): Promise<TestClient> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}`)
      const client = new TestClient(ws)
      ws.once('open', () => resolve(client))
      ws.once('error', reject)
    })
  }

  send(msg: ClientMessage): void {
    this.ws.send(JSON.stringify(msg))
  }

  sendRaw(text: string): void {
    this.ws.send(text)
  }

  next<T extends ServerMessageType>(type: T, timeoutMs = 2_000): Promise<MessageOf<T>> {
    const index = this.queue.findIndex((m) => m.type === type)
    if (index >= 0) {
      const [msg] = this.queue.splice(index, 1)
      return Promise.resolve(msg as MessageOf<T>)
    }
    return new Promise<MessageOf<T>>((resolve, reject) => {
      const timer = setTimeout(() => {
        const i = this.waiters.findIndex((w) => w.timer === timer)
        if (i >= 0) this.waiters.splice(i, 1)
        reject(new Error(`Tiempo agotado esperando '${type}'. En cola: ${JSON.stringify(this.queue)}`))
      }, timeoutMs)
      this.waiters.push({ type, resolve: (m) => resolve(m as MessageOf<T>), reject, timer })
    })
  }

  /** Comprueba que no llega ningún mensaje del tipo indicado durante `ms`. */
  async expectNone(type: ServerMessageType, ms = 150): Promise<void> {
    await new Promise((r) => setTimeout(r, ms))
    assert.equal(
      this.queue.some((m) => m.type === type),
      false,
      `No se esperaba '${type}'`
    )
  }

  async register(id: string, name?: string): Promise<void> {
    this.send(name ? { type: 'register', id, name } : { type: 'register', id })
    const msg = await this.next('registered')
    assert.equal(msg.id, id)
  }

  close(): Promise<void> {
    return new Promise((resolve) => {
      if (this.ws.readyState === WebSocket.CLOSED) return resolve()
      this.ws.once('close', () => resolve())
      this.ws.close()
    })
  }
}

const ID_A = '111111111'
const ID_B = '222222222'
const ID_C = '333333333'

describe('protocolo: parseClientMessage', () => {
  it('rechaza JSON inválido y tipos desconocidos', () => {
    assert.equal(parseClientMessage('{no json'), null)
    assert.equal(parseClientMessage('[]'), null)
    assert.equal(parseClientMessage(JSON.stringify({ type: 'hack' })), null)
    assert.equal(parseClientMessage(JSON.stringify({ type: 'register' })), null)
  })

  it('valida la carga de señalización', () => {
    assert.equal(
      parseClientMessage(JSON.stringify({ type: 'signal', sessionId: 'x', payload: { kind: 'offer' } })),
      null
    )
    const ok = parseClientMessage(
      JSON.stringify({
        type: 'signal',
        sessionId: 'x',
        payload: { kind: 'ice', candidate: { candidate: 'candidate:1', sdpMid: '0', sdpMLineIndex: 0 } }
      })
    )
    assert.deepEqual(ok, {
      type: 'signal',
      sessionId: 'x',
      payload: { kind: 'ice', candidate: { candidate: 'candidate:1', sdpMid: '0', sdpMLineIndex: 0 } }
    })
  })
})

describe('servidor de señalización', () => {
  let server: SignalingServer
  const opened: TestClient[] = []

  async function client(): Promise<TestClient> {
    const c = await TestClient.open(server.port)
    opened.push(c)
    return c
  }

  /** Crea A y B registrados con una sesión activa entre ellos (A = solicitante, B = host). */
  async function activeSession(): Promise<{ a: TestClient; b: TestClient; sessionId: string }> {
    const a = await client()
    const b = await client()
    await a.register(ID_A, 'Equipo A')
    await b.register(ID_B, 'Equipo B')
    a.send({ type: 'connect-request', targetId: ID_B })
    const sent = await a.next('request-sent')
    const incoming = await b.next('incoming-request')
    assert.equal(incoming.sessionId, sent.sessionId)
    b.send({ type: 'connect-response', sessionId: sent.sessionId, accepted: true })
    await a.next('request-accepted')
    await b.next('session-started')
    return { a, b, sessionId: sent.sessionId }
  }

  beforeEach(async () => {
    server = await startSignalingServer({
      port: 0,
      host: '127.0.0.1',
      requestTimeoutMs: 300,
      logger: silentLogger
    })
  })

  afterEach(async () => {
    await Promise.all(opened.splice(0).map((c) => c.close()))
    await server.close()
  })

  it('expone /health con estadísticas', async () => {
    const res = await fetch(`http://127.0.0.1:${server.port}/health`)
    assert.equal(res.status, 200)
    const body = (await res.json()) as { ok: boolean; service: string; clients: number }
    assert.equal(body.ok, true)
    assert.equal(body.service, 'remotozas-signaling')
  })

  it('registra un ID válido y acepta el formato con espacios', async () => {
    const a = await client()
    a.send({ type: 'register', id: '123 456 789' })
    const msg = await a.next('registered')
    assert.equal(msg.id, '123456789')
    assert.equal(server.stats().registered, 1)
  })

  it('rechaza IDs inválidos', async () => {
    const a = await client()
    a.send({ type: 'register', id: '12345' })
    const err = await a.next('error')
    assert.equal(err.code, 'INVALID_ID')
    assert.equal(err.requestType, 'register')
  })

  it('impide registrar un ID ya en uso', async () => {
    const a = await client()
    const b = await client()
    await a.register(ID_A)
    b.send({ type: 'register', id: ID_A })
    const err = await b.next('error')
    assert.equal(err.code, 'ID_IN_USE')
  })

  it('responde INVALID_MESSAGE a mensajes mal formados', async () => {
    const a = await client()
    a.sendRaw('esto no es JSON')
    const err = await a.next('error')
    assert.equal(err.code, 'INVALID_MESSAGE')
  })

  it('exige registro antes de conectar', async () => {
    const a = await client()
    a.send({ type: 'connect-request', targetId: ID_B })
    const err = await a.next('error')
    assert.equal(err.code, 'NOT_REGISTERED')
  })

  it('informa PEER_OFFLINE y SELF_CONNECT', async () => {
    const a = await client()
    await a.register(ID_A)

    a.send({ type: 'connect-request', targetId: ID_B })
    assert.equal((await a.next('error')).code, 'PEER_OFFLINE')

    a.send({ type: 'connect-request', targetId: ID_A })
    assert.equal((await a.next('error')).code, 'SELF_CONNECT')
  })

  it('flujo completo: solicitud, aceptación, SDP/ICE y colgado', async () => {
    const { a, b, sessionId } = await activeSession()
    assert.deepEqual(server.stats().sessions, { pending: 0, active: 1 })

    // B (host) envía la oferta con su pista de vídeo
    b.send({ type: 'signal', sessionId, payload: { kind: 'offer', sdp: 'v=0 oferta' } })
    const offer = await a.next('signal')
    assert.equal(offer.fromId, ID_B)
    assert.deepEqual(offer.payload, { kind: 'offer', sdp: 'v=0 oferta' })

    // A responde
    a.send({ type: 'signal', sessionId, payload: { kind: 'answer', sdp: 'v=0 respuesta' } })
    const answer = await b.next('signal')
    assert.equal(answer.fromId, ID_A)
    assert.deepEqual(answer.payload, { kind: 'answer', sdp: 'v=0 respuesta' })

    // Intercambio de candidatos ICE
    const candidate = { candidate: 'candidate:0 1 UDP 1 10.0.0.1 5000 typ host', sdpMid: '0', sdpMLineIndex: 0 }
    a.send({ type: 'signal', sessionId, payload: { kind: 'ice', candidate } })
    const ice = await b.next('signal')
    assert.deepEqual(ice.payload, { kind: 'ice', candidate })

    // A cuelga
    a.send({ type: 'hangup', sessionId })
    const bye = await b.next('peer-hangup')
    assert.equal(bye.reason, 'hangup')
    assert.equal(bye.peerId, ID_A)
    assert.deepEqual(server.stats().sessions, { pending: 0, active: 0 })
  })

  it('incluye el nombre del solicitante en la solicitud entrante', async () => {
    const a = await client()
    const b = await client()
    await a.register(ID_A, 'Recepción')
    await b.register(ID_B)
    a.send({ type: 'connect-request', targetId: ID_B })
    const incoming = await b.next('incoming-request')
    assert.equal(incoming.fromId, ID_A)
    assert.equal(incoming.fromName, 'Recepción')
  })

  it('transmite el modo de acceso (attended por defecto, unattended si se pide)', async () => {
    const a = await client()
    const b = await client()
    await a.register(ID_A)
    await b.register(ID_B)

    a.send({ type: 'connect-request', targetId: ID_B })
    const first = await b.next('incoming-request')
    assert.equal(first.mode, 'attended')
    b.send({ type: 'connect-response', sessionId: first.sessionId, accepted: false })
    await a.next('request-rejected')

    a.send({ type: 'connect-request', targetId: ID_B, mode: 'unattended' })
    const second = await b.next('incoming-request')
    assert.equal(second.mode, 'unattended')
  })

  it('rechaza modos de acceso desconocidos', () => {
    assert.equal(parseClientMessage(JSON.stringify({ type: 'connect-request', targetId: ID_B, mode: 'root' })), null)
  })

  it('notifica el rechazo al solicitante', async () => {
    const a = await client()
    const b = await client()
    await a.register(ID_A)
    await b.register(ID_B)
    a.send({ type: 'connect-request', targetId: ID_B })
    const { sessionId } = await b.next('incoming-request')
    b.send({ type: 'connect-response', sessionId, accepted: false })
    const rejected = await a.next('request-rejected')
    assert.equal(rejected.reason, 'rejected')
    assert.equal(rejected.peerId, ID_B)

    // Tras el rechazo ambos quedan libres para una nueva solicitud
    a.send({ type: 'connect-request', targetId: ID_B })
    await a.next('request-sent')
  })

  it('el solicitante puede cancelar una solicitud pendiente', async () => {
    const a = await client()
    const b = await client()
    await a.register(ID_A)
    await b.register(ID_B)
    a.send({ type: 'connect-request', targetId: ID_B })
    const { sessionId } = await a.next('request-sent')
    await b.next('incoming-request')
    a.send({ type: 'hangup', sessionId })
    const bye = await b.next('peer-hangup')
    assert.equal(bye.reason, 'cancelled')
  })

  it('expira solicitudes sin respuesta', async () => {
    const a = await client()
    const b = await client()
    await a.register(ID_A)
    await b.register(ID_B)
    a.send({ type: 'connect-request', targetId: ID_B })
    await b.next('incoming-request')
    const rejected = await a.next('request-rejected', 2_000)
    assert.equal(rejected.reason, 'timeout')
    const bye = await b.next('peer-hangup')
    assert.equal(bye.reason, 'timeout')
  })

  it('no reenvía señales antes de aceptar la sesión', async () => {
    const a = await client()
    const b = await client()
    await a.register(ID_A)
    await b.register(ID_B)
    a.send({ type: 'connect-request', targetId: ID_B })
    const { sessionId } = await a.next('request-sent')
    a.send({ type: 'signal', sessionId, payload: { kind: 'offer', sdp: 'v=0' } })
    assert.equal((await a.next('error')).code, 'UNKNOWN_SESSION')
    await b.expectNone('signal')
  })

  it('solo el host puede responder a la solicitud', async () => {
    const a = await client()
    const b = await client()
    await a.register(ID_A)
    await b.register(ID_B)
    a.send({ type: 'connect-request', targetId: ID_B })
    const { sessionId } = await a.next('request-sent')
    a.send({ type: 'connect-response', sessionId, accepted: true })
    assert.equal((await a.next('error')).code, 'UNKNOWN_SESSION')
  })

  it('un tercero no puede inyectar señales en una sesión ajena', async () => {
    const { b, sessionId } = await activeSession()
    const c = await client()
    await c.register(ID_C)
    c.send({ type: 'signal', sessionId, payload: { kind: 'offer', sdp: 'v=0 intruso' } })
    assert.equal((await c.next('error')).code, 'UNKNOWN_SESSION')
    await b.expectNone('signal')
  })

  it('rechaza con PEER_BUSY si el destino ya está en sesión', async () => {
    await activeSession()
    const c = await client()
    await c.register(ID_C)
    c.send({ type: 'connect-request', targetId: ID_B })
    assert.equal((await c.next('error')).code, 'PEER_BUSY')
  })

  it('rechaza con BUSY si el solicitante ya tiene una sesión', async () => {
    const { a } = await activeSession()
    const c = await client()
    await c.register(ID_C)
    a.send({ type: 'connect-request', targetId: ID_C })
    assert.equal((await a.next('error')).code, 'BUSY')
  })

  it('al desconectarse un extremo se avisa al otro y se libera el ID', async () => {
    const { a, b } = await activeSession()
    await a.close()
    const bye = await b.next('peer-hangup')
    assert.equal(bye.reason, 'disconnected')
    assert.equal(bye.peerId, ID_A)

    const a2 = await client()
    await a2.register(ID_A)
    assert.equal(server.stats().registered, 2)
  })

  it('si el host se desconecta con la solicitud pendiente, el solicitante recibe un rechazo', async () => {
    const a = await client()
    const b = await client()
    await a.register(ID_A)
    await b.register(ID_B)
    a.send({ type: 'connect-request', targetId: ID_B })
    await b.next('incoming-request')
    await b.close()
    const rejected = await a.next('request-rejected')
    assert.equal(rejected.reason, 'rejected')
  })
})
