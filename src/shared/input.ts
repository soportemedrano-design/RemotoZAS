/**
 * Eventos de control remoto que viajan por el RTCDataChannel (visor → host)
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
  /** Combinación: pulsa las teclas en orden y las suelta en orden inverso. */
  | { t: 'combo'; codes: string[] }
  | { t: 'release-all' }

export type RemoteInputType = RemoteInputEvent['t']

/** Máximo de "pasos" de rueda por evento (protege contra valores absurdos). */
export const MAX_WHEEL_STEPS = 20
export const MAX_COMBO_KEYS = 5

const KEY_CODE_REGEX = /^[A-Za-z0-9]{1,32}$/
const MOUSE_BUTTONS: readonly MouseButton[] = ['left', 'middle', 'right']

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isUnit(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1
}

function isWheelSteps(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && Math.abs(value) <= MAX_WHEEL_STEPS
}

function isKeyCode(value: unknown): value is string {
  return typeof value === 'string' && KEY_CODE_REGEX.test(value)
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
      if (!isKeyCode(value.code)) return null
      if (typeof value.down !== 'boolean') return null
      return { t: 'key', code: value.code, down: value.down }

    case 'combo': {
      const codes = value.codes
      if (!Array.isArray(codes) || codes.length === 0 || codes.length > MAX_COMBO_KEYS) return null
      if (!codes.every(isKeyCode)) return null
      return { t: 'combo', codes: [...codes] as string[] }
    }

    case 'release-all':
      return { t: 'release-all' }

    default:
      return null
  }
}

const INPUT_TYPES: ReadonlySet<string> = new Set(['move', 'button', 'wheel', 'key', 'combo', 'release-all'])

/** Indica si un mensaje del canal es un evento de entrada (frente a otros mensajes de control). */
export function isInputMessage(value: unknown): boolean {
  return isRecord(value) && typeof value.t === 'string' && INPUT_TYPES.has(value.t)
}

/** Combinaciones del menú "Teclas especiales" del visor. */
export interface SpecialKeyCombo {
  id: string
  label: string
  codes: string[]
}

export const SPECIAL_KEY_COMBOS: readonly SpecialKeyCombo[] = [
  { id: 'task-manager', label: 'Ctrl + Mayús + Esc (Administrador de tareas)', codes: ['ControlLeft', 'ShiftLeft', 'Escape'] },
  { id: 'alt-tab', label: 'Alt + Tab', codes: ['AltLeft', 'Tab'] },
  { id: 'alt-f4', label: 'Alt + F4', codes: ['AltLeft', 'F4'] },
  { id: 'win', label: 'Tecla Windows', codes: ['MetaLeft'] },
  { id: 'win-d', label: 'Win + D (mostrar escritorio)', codes: ['MetaLeft', 'KeyD'] },
  { id: 'win-e', label: 'Win + E (Explorador)', codes: ['MetaLeft', 'KeyE'] },
  { id: 'win-r', label: 'Win + R (Ejecutar)', codes: ['MetaLeft', 'KeyR'] },
  { id: 'print', label: 'Impr Pant', codes: ['PrintScreen'] }
]
