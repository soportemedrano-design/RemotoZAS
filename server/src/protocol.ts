/**
 * Protocolo de señalización de RemotoZAS (JSON sobre WebSocket).
 *
 * IMPORTANTE: la aplicación Electron mantiene una copia de estos tipos en
 * `src/shared/signaling.ts`. Si cambias el protocolo, actualiza ambos archivos.
 *
 * Flujo típico:
 *   A → register            ← registered
 *   B → register            ← registered
 *   A → connect-request(B)  ← request-sent           B ← incoming-request
 *   B → connect-response(✓) A ← request-accepted     B ← session-started
 *   B/A → signal (offer/answer/ice) reenviado al otro extremo de la sesión
 *   A/B → hangup            el otro extremo ← peer-hangup
 */

export const PEER_ID_REGEX = /^\d{9}$/
export const MAX_NAME_LENGTH = 64

export interface IceCandidatePayload {
  candidate: string
  sdpMid: string | null
  sdpMLineIndex: number | null
  usernameFragment?: string | null
}

export type SignalPayload =
  | { kind: 'offer'; sdp: string }
  | { kind: 'answer'; sdp: string }
  | { kind: 'ice'; candidate: IceCandidatePayload }

/**
 * attended: el usuario del host debe aceptar la solicitud.
 * unattended: el visor aporta una contraseña que el host verifica por el canal P2P cifrado
 * (el servidor nunca la ve); si el host no tiene activado el acceso desatendido, se trata como attended.
 */
export type AccessMode = 'attended' | 'unattended'

export type ClientMessage =
  | { type: 'register'; id: string; name?: string }
  | { type: 'connect-request'; targetId: string; mode?: AccessMode }
  | { type: 'connect-response'; sessionId: string; accepted: boolean }
  | { type: 'signal'; sessionId: string; payload: SignalPayload }
  | { type: 'hangup'; sessionId: string }

export type ClientMessageType = ClientMessage['type']

export type ErrorCode =
  | 'INVALID_MESSAGE'
  | 'INVALID_ID'
  | 'ID_IN_USE'
  | 'ALREADY_REGISTERED'
  | 'NOT_REGISTERED'
  | 'SELF_CONNECT'
  | 'BUSY'
  | 'PEER_OFFLINE'
  | 'PEER_BUSY'
  | 'UNKNOWN_SESSION'

export type RejectReason = 'rejected' | 'timeout'
export type HangupReason = 'hangup' | 'cancelled' | 'disconnected' | 'timeout'

export type ServerMessage =
  | { type: 'registered'; id: string }
  | { type: 'error'; code: ErrorCode; message: string; requestType?: ClientMessageType }
  | { type: 'request-sent'; sessionId: string; targetId: string }
  | { type: 'incoming-request'; sessionId: string; fromId: string; fromName?: string; mode: AccessMode }
  | { type: 'request-accepted'; sessionId: string; peerId: string }
  | { type: 'request-rejected'; sessionId: string; peerId: string; reason: RejectReason }
  | { type: 'session-started'; sessionId: string; peerId: string }
  | { type: 'signal'; sessionId: string; fromId: string; payload: SignalPayload }
  | { type: 'peer-hangup'; sessionId: string; peerId: string; reason: HangupReason }

export type ServerMessageType = ServerMessage['type']

// ---------------------------------------------------------------------------
// Validación de mensajes entrantes (el servidor nunca confía en el cliente)
// ---------------------------------------------------------------------------

type JsonObject = Record<string, unknown>

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isNonEmptyString(value: unknown, maxLength: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= maxLength
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === 'string'
}

function isNullableInteger(value: unknown): value is number | null {
  return value === null || (typeof value === 'number' && Number.isInteger(value) && value >= 0)
}

const SESSION_ID_MAX = 64
const SDP_MAX = 200_000
const CANDIDATE_MAX = 2_048

function parseSignalPayload(value: unknown): SignalPayload | null {
  if (!isObject(value)) return null

  switch (value.kind) {
    case 'offer':
    case 'answer':
      if (!isNonEmptyString(value.sdp, SDP_MAX)) return null
      return { kind: value.kind, sdp: value.sdp }

    case 'ice': {
      const c = value.candidate
      if (!isObject(c)) return null
      if (typeof c.candidate !== 'string' || c.candidate.length > CANDIDATE_MAX) return null
      if (!isNullableString(c.sdpMid ?? null)) return null
      if (!isNullableInteger(c.sdpMLineIndex ?? null)) return null
      const ufrag = c.usernameFragment
      if (ufrag !== undefined && !isNullableString(ufrag)) return null

      const candidate: IceCandidatePayload = {
        candidate: c.candidate,
        sdpMid: (c.sdpMid as string | null | undefined) ?? null,
        sdpMLineIndex: (c.sdpMLineIndex as number | null | undefined) ?? null
      }
      if (ufrag !== undefined) candidate.usernameFragment = ufrag as string | null
      return { kind: 'ice', candidate }
    }

    default:
      return null
  }
}

/**
 * Convierte texto crudo en un `ClientMessage` validado.
 * Devuelve `null` si el JSON es inválido o no cumple el esquema.
 */
export function parseClientMessage(raw: string): ClientMessage | null {
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    return null
  }
  if (!isObject(data)) return null

  switch (data.type) {
    case 'register': {
      if (typeof data.id !== 'string') return null
      if (data.name !== undefined && typeof data.name !== 'string') return null
      const msg: Extract<ClientMessage, { type: 'register' }> = { type: 'register', id: data.id }
      if (typeof data.name === 'string' && data.name.trim().length > 0) {
        msg.name = data.name.trim().slice(0, MAX_NAME_LENGTH)
      }
      return msg
    }

    case 'connect-request': {
      if (typeof data.targetId !== 'string') return null
      if (data.mode !== undefined && data.mode !== 'attended' && data.mode !== 'unattended') return null
      const msg: Extract<ClientMessage, { type: 'connect-request' }> = { type: 'connect-request', targetId: data.targetId }
      if (data.mode !== undefined) msg.mode = data.mode
      return msg
    }

    case 'connect-response':
      if (!isNonEmptyString(data.sessionId, SESSION_ID_MAX)) return null
      if (typeof data.accepted !== 'boolean') return null
      return { type: 'connect-response', sessionId: data.sessionId, accepted: data.accepted }

    case 'signal': {
      if (!isNonEmptyString(data.sessionId, SESSION_ID_MAX)) return null
      const payload = parseSignalPayload(data.payload)
      if (!payload) return null
      return { type: 'signal', sessionId: data.sessionId, payload }
    }

    case 'hangup':
      if (!isNonEmptyString(data.sessionId, SESSION_ID_MAX)) return null
      return { type: 'hangup', sessionId: data.sessionId }

    default:
      return null
  }
}

/** Quita espacios/guiones de un ID introducido por el usuario: "123 456 789" → "123456789". */
export function normalizePeerId(input: string): string {
  return input.replace(/[\s-]/g, '')
}

export function isValidPeerId(id: string): boolean {
  return PEER_ID_REGEX.test(id)
}
