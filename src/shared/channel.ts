/**
 * Mensajes de control del DataChannel "input" (además de los eventos de entrada
 * de `input.ts`). Todo viaja cifrado extremo a extremo (DTLS); el servidor de
 * señalización nunca ve estos mensajes.
 */

/** Perfiles de calidad/fluidez del vídeo. */
export type QualityPreset = 'balanced' | 'quality' | 'smooth' | 'saver'

export const QUALITY_PRESETS: readonly QualityPreset[] = ['balanced', 'quality', 'smooth', 'saver']

export interface QualitySettings {
  label: string
  description: string
  maxBitrate: number
  maxFramerate: number
  scaleResolutionDownBy: number
  /** Equivale a RTCDegradationPreference (no se usa el tipo DOM para que compile también en main). */
  degradationPreference: 'balanced' | 'maintain-framerate' | 'maintain-resolution'
  contentHint: 'detail' | 'motion' | 'text'
}

export const QUALITY_SETTINGS: Record<QualityPreset, QualitySettings> = {
  balanced: {
    label: 'Equilibrado',
    description: '30 fps · resolución completa · hasta 5 Mbps',
    maxBitrate: 5_000_000,
    maxFramerate: 30,
    scaleResolutionDownBy: 1,
    degradationPreference: 'balanced',
    contentHint: 'detail'
  },
  quality: {
    label: 'Mejor calidad',
    description: 'Texto nítido · prioriza la resolución · hasta 10 Mbps',
    maxBitrate: 10_000_000,
    maxFramerate: 30,
    scaleResolutionDownBy: 1,
    degradationPreference: 'maintain-resolution',
    contentHint: 'text'
  },
  smooth: {
    label: 'Más fluido',
    description: '60 fps · prioriza el movimiento · resolución reducida',
    maxBitrate: 6_000_000,
    maxFramerate: 60,
    scaleResolutionDownBy: 1.5,
    degradationPreference: 'maintain-framerate',
    contentHint: 'motion'
  },
  saver: {
    label: 'Ahorro de datos',
    description: '15 fps · media resolución · hasta 1 Mbps',
    maxBitrate: 1_000_000,
    maxFramerate: 15,
    scaleResolutionDownBy: 2,
    degradationPreference: 'balanced',
    contentHint: 'detail'
  }
}

/** Pantalla del host que el visor puede elegir. */
export interface RemoteScreen {
  id: string
  name: string
  width: number
  height: number
  isPrimary: boolean
}

export type AuthFailureReason = 'invalid' | 'locked' | 'disabled' | 'timeout'

export type ViewerToHostControl =
  | { t: 'auth'; password: string }
  | { t: 'clipboard'; text: string }
  | { t: 'select-screen'; id: string }
  | { t: 'quality'; preset: QualityPreset }

export type HostToViewerMessage =
  | {
      t: 'control-state'
      /** El usuario del host permite el control. */
      allowed: boolean
      /** El host tiene un motor de entrada nativo operativo. */
      available: boolean
      /** El host puede generar Ctrl+Alt+Supr (requiere el servicio de RemotoZAS). */
      sas: boolean
    }
  | { t: 'auth-result'; ok: boolean; reason?: AuthFailureReason }
  | { t: 'screens'; screens: RemoteScreen[]; activeId: string | null }
  | { t: 'clipboard'; text: string }
  | { t: 'quality-applied'; preset: QualityPreset }

export const MAX_CLIPBOARD_TEXT = 1_000_000
export const MAX_PASSWORD_LENGTH = 128

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isPreset(value: unknown): value is QualityPreset {
  return typeof value === 'string' && (QUALITY_PRESETS as readonly string[]).includes(value)
}

export function parseViewerControl(value: unknown): ViewerToHostControl | null {
  if (!isRecord(value)) return null
  switch (value.t) {
    case 'auth':
      if (typeof value.password !== 'string' || value.password.length > MAX_PASSWORD_LENGTH) return null
      return { t: 'auth', password: value.password }
    case 'clipboard':
      if (typeof value.text !== 'string' || value.text.length > MAX_CLIPBOARD_TEXT) return null
      return { t: 'clipboard', text: value.text }
    case 'select-screen':
      if (typeof value.id !== 'string' || value.id.length === 0 || value.id.length > 256) return null
      return { t: 'select-screen', id: value.id }
    case 'quality':
      if (!isPreset(value.preset)) return null
      return { t: 'quality', preset: value.preset }
    default:
      return null
  }
}

function parseScreen(value: unknown): RemoteScreen | null {
  if (!isRecord(value)) return null
  if (typeof value.id !== 'string' || typeof value.name !== 'string') return null
  if (typeof value.width !== 'number' || typeof value.height !== 'number' || typeof value.isPrimary !== 'boolean') return null
  return {
    id: value.id,
    name: value.name.slice(0, 64),
    width: value.width,
    height: value.height,
    isPrimary: value.isPrimary
  }
}

export function parseHostMessage(value: unknown): HostToViewerMessage | null {
  if (!isRecord(value)) return null
  switch (value.t) {
    case 'control-state':
      if (typeof value.allowed !== 'boolean' || typeof value.available !== 'boolean') return null
      return { t: 'control-state', allowed: value.allowed, available: value.available, sas: value.sas === true }
    case 'auth-result': {
      if (typeof value.ok !== 'boolean') return null
      const reasons: readonly string[] = ['invalid', 'locked', 'disabled', 'timeout']
      const msg: Extract<HostToViewerMessage, { t: 'auth-result' }> = { t: 'auth-result', ok: value.ok }
      if (typeof value.reason === 'string' && reasons.includes(value.reason)) {
        msg.reason = value.reason as AuthFailureReason
      }
      return msg
    }
    case 'screens': {
      if (!Array.isArray(value.screens) || value.screens.length > 16) return null
      const screens = value.screens.map(parseScreen)
      if (screens.some((s) => s === null)) return null
      const activeId = typeof value.activeId === 'string' ? value.activeId : null
      return { t: 'screens', screens: screens as RemoteScreen[], activeId }
    }
    case 'clipboard':
      if (typeof value.text !== 'string' || value.text.length > MAX_CLIPBOARD_TEXT) return null
      return { t: 'clipboard', text: value.text }
    case 'quality-applied':
      if (!isPreset(value.preset)) return null
      return { t: 'quality-applied', preset: value.preset }
    default:
      return null
  }
}
