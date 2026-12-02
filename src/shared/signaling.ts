/**
 * Contrato de señalización compartido por main, preload y renderer.
 *
 * Copia de los tipos de `server/src/protocol.ts` (el servidor es un paquete
 * independiente). Si cambias el protocolo, actualiza ambos archivos.
 */

export const PEER_ID_REGEX = /^\d{9}$/
export const DEFAULT_SIGNALING_URL = 'ws://localhost:8080'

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

/** Quita espacios/guiones: "123 456 789" → "123456789". */
export function normalizePeerId(input: string): string {
  return input.replace(/[\s-]/g, '')
}

export function isValidPeerId(id: string): boolean {
  return PEER_ID_REGEX.test(id)
}

/** "123456789" → "123 456 789". Devuelve la entrada tal cual si no es un ID válido. */
export function formatPeerId(id: string): string {
  const clean = normalizePeerId(id)
  if (!isValidPeerId(clean)) return id
  return `${clean.slice(0, 3)} ${clean.slice(3, 6)} ${clean.slice(6, 9)}`
}

/** Mensajes legibles para mostrar en la interfaz. */
export const ERROR_MESSAGES: Record<ErrorCode, string> = {
  INVALID_MESSAGE: 'Mensaje inválido enviado al servidor.',
  INVALID_ID: 'El ID debe tener 9 dígitos.',
  ID_IN_USE: 'Este ID ya está conectado desde otro equipo.',
  ALREADY_REGISTERED: 'Esta conexión ya estaba registrada.',
  NOT_REGISTERED: 'Aún no estás registrado en el servidor.',
  SELF_CONNECT: 'No puedes conectarte a tu propio puesto.',
  BUSY: 'Ya tienes una sesión en curso.',
  PEER_OFFLINE: 'El puesto remoto no está conectado.',
  PEER_BUSY: 'El puesto remoto está ocupado en otra sesión.',
  UNKNOWN_SESSION: 'La sesión ya no existe.'
}
