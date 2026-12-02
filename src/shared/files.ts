/**
 * Protocolo de transferencia de archivos por el DataChannel "files".
 *
 * Cada lado envía sus archivos de uno en uno:
 *   {t:'file-start', id, name, size}  →  N trozos binarios (ArrayBuffer)  →  {t:'file-end', id}
 * El receptor puede abortar con {t:'file-cancel', id}; el emisor también.
 * Al terminar de guardar, el receptor confirma con {t:'file-saved', id} o {t:'file-error', id}.
 */

export const FILE_CHUNK_SIZE = 16 * 1024
/** Umbral de búfer del DataChannel para aplicar contrapresión. */
export const FILE_BUFFER_HIGH = 1024 * 1024
export const FILE_BUFFER_LOW = 256 * 1024
export const MAX_FILE_SIZE = 4 * 1024 * 1024 * 1024 // 4 GiB
export const MAX_FILE_NAME = 200

export type FileControlMessage =
  | { t: 'file-start'; id: string; name: string; size: number }
  | { t: 'file-end'; id: string }
  | { t: 'file-cancel'; id: string }
  | { t: 'file-saved'; id: string }
  | { t: 'file-error'; id: string; message: string }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9-]{1,64}$/.test(value)
}

export function parseFileControl(value: unknown): FileControlMessage | null {
  if (!isRecord(value) || !isId(value.id)) return null
  switch (value.t) {
    case 'file-start':
      if (typeof value.name !== 'string' || value.name.length === 0 || value.name.length > 1024) return null
      if (typeof value.size !== 'number' || !Number.isInteger(value.size) || value.size < 0 || value.size > MAX_FILE_SIZE) {
        return null
      }
      return { t: 'file-start', id: value.id, name: value.name, size: value.size }
    case 'file-end':
      return { t: 'file-end', id: value.id }
    case 'file-cancel':
      return { t: 'file-cancel', id: value.id }
    case 'file-saved':
      return { t: 'file-saved', id: value.id }
    case 'file-error':
      return { t: 'file-error', id: value.id, message: typeof value.message === 'string' ? value.message.slice(0, 300) : 'Error' }
    default:
      return null
  }
}

export type TransferDirection = 'send' | 'receive'
export type TransferStatus = 'queued' | 'active' | 'done' | 'error' | 'cancelled'

export interface TransferInfo {
  id: string
  direction: TransferDirection
  name: string
  size: number
  transferred: number
  status: TransferStatus
  /** Ruta donde se guardó (solo recepciones completadas). */
  savedPath?: string
  error?: string
}
