/**
 * Eventos de control remoto que viajan por el RTCDataChannel (cliente → host)
 * y que el renderer del host reenvía al proceso main por IPC.
 *
 * Las coordenadas son RELATIVAS a la pantalla capturada: 0..1 en ambos ejes.
 * Las teclas usan `KeyboardEvent.code` (tecla física), no `key`, para que la
 * distribución del teclado del host sea la que decida el carácter final.
 */

export type MouseButton = 'left' | 'middle' | 'right'

export type RemoteInputEvent =
  | { t: 'move'; x: number; y: number }
  | { t: 'button'; button: MouseButton; down: boolean; x: number; y: number }
  | { t: 'wheel'; dx: number; dy: number }
  | { t: 'key'; code: string; down: boolean }
  | { t: 'release-all' }

/** Mensajes host → visor por el mismo DataChannel. */
export type HostToViewerMessage = {
  t: 'control-state'
  /** El usuario del host permite el control. */
  allowed: boolean
  /** El host tiene un motor de entrada nativo operativo. */
  available: boolean
}

export function parseHostToViewerMessage(value: unknown): HostToViewerMessage | null {
  if (typeof value !== 'object' || value === null) return null
  const v = value as Record<string, unknown>
  if (v.t !== 'control-state' || typeof v.allowed !== 'boolean' || typeof v.available !== 'boolean') return null
  return { t: 'control-state', allowed: v.allowed, available: v.available }
}

/** Máximo de "pasos" de rueda por evento (protege contra valores absurdos). */
export const MAX_WHEEL_STEPS = 20

const KEY_CODE_REGEX = /^[A-Za-z0-9]{1,32}$/
const MOUSE_BUTTONS: readonly MouseButton[] = ['left', 'middle', 'right']

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isUnit(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1
}

function isWheelSteps(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    Math.abs(value) <= MAX_WHEEL_STEPS
  )
}

/** Valida un evento recibido (del DataChannel o por IPC). Devuelve `null` si no es válido. */
export function parseRemoteInputEvent(value: unknown): RemoteInputEvent | null {
  if (!isRecord(value)) return null

  switch (value.t) {
    case 'move':
      if (!isUnit(value.x) || !isUnit(value.y)) return null
      return { t: 'move', x: value.x, y: value.y }

    case 'button':
      if (typeof value.button !== 'string' || !MOUSE_BUTTONS.includes(value.button as MouseButton)) return null
      if (typeof value.down !== 'boolean') return null
      if (!isUnit(value.x) || !isUnit(value.y)) return null
      return { t: 'button', button: value.button as MouseButton, down: value.down, x: value.x, y: value.y }

    case 'wheel':
      if (!isWheelSteps(value.dx) || !isWheelSteps(value.dy)) return null
      if (value.dx === 0 && value.dy === 0) return null
      return { t: 'wheel', dx: value.dx, dy: value.dy }

    case 'key':
      if (typeof value.code !== 'string' || !KEY_CODE_REGEX.test(value.code)) return null
      if (typeof value.down !== 'boolean') return null
      return { t: 'key', code: value.code, down: value.down }

    case 'release-all':
      return { t: 'release-all' }

    default:
      return null
  }
}
