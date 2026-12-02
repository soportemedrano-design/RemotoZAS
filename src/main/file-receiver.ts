import { randomUUID } from 'node:crypto'
import { createWriteStream, type WriteStream } from 'node:fs'
import { mkdir, open, unlink } from 'node:fs/promises'
import { basename, extname, join, resolve, sep } from 'node:path'
import { MAX_FILE_NAME, MAX_FILE_SIZE } from '@shared/files'
import { log } from './logger'

interface Incoming {
  path: string
  size: number
  written: number
  stream: WriteStream
  failed: Error | null
}

const MAX_CONCURRENT = 4
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i

/** Nombre de archivo seguro: sin rutas, caracteres prohibidos ni nombres reservados. */
export function sanitizeFileName(name: string): string {
  let clean = basename(name.replace(/\\/g, '/'))
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/[. ]+$/, '')
    .trim()
  if (!clean || clean === '.' || clean === '..') clean = 'archivo'
  const ext = extname(clean)
  let stem = clean.slice(0, clean.length - ext.length)
  if (WINDOWS_RESERVED.test(stem)) stem = `_${stem}`
  const maxStem = Math.max(1, MAX_FILE_NAME - ext.length)
  return `${stem.slice(0, maxStem)}${ext.slice(0, 20)}`
}

/**
 * Guarda los archivos recibidos por el DataChannel en la carpeta de descargas
 * (`<Descargas>/RemotoZAS`, o REMOTOZAS_DOWNLOAD_DIR). Nunca sobrescribe:
 * si el nombre existe, añade " (1)", " (2)"...
 */
export class FileReceiver {
  private readonly incoming = new Map<string, Incoming>()

  constructor(readonly directory: string) {}

  async begin(name: string, size: number): Promise<string> {
    if (!Number.isInteger(size) || size < 0 || size > MAX_FILE_SIZE) throw new Error('Tamaño de archivo inválido')
    if (this.incoming.size >= MAX_CONCURRENT) throw new Error('Demasiadas transferencias simultáneas')

    await mkdir(this.directory, { recursive: true })
    const safe = sanitizeFileName(name)
    const ext = extname(safe)
    const stem = safe.slice(0, safe.length - ext.length)

    // Reserva un nombre libre de forma atómica (flag 'wx').
    let path = ''
    for (let i = 0; i < 1000; i++) {
      const candidate = join(this.directory, i === 0 ? safe : `${stem} (${i})${ext}`)
      try {
        const handle = await open(candidate, 'wx')
        await handle.close()
        path = candidate
        break
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
      }
    }
    if (!path) throw new Error('No se encontró un nombre libre para el archivo')

    const id = randomUUID()
    const entry: Incoming = { path, size, written: 0, stream: createWriteStream(path, { flags: 'w' }), failed: null }
    entry.stream.on('error', (err) => {
      entry.failed = err
    })
    this.incoming.set(id, entry)
    log.info(`Recibiendo archivo "${safe}" (${size} bytes)`)
    return id
  }

  chunk(id: string, data: Uint8Array): void {
    const entry = this.incoming.get(id)
    if (!entry || entry.failed) return
    if (entry.written + data.byteLength > entry.size) {
      entry.failed = new Error('El archivo recibido supera el tamaño anunciado')
      return
    }
    entry.written += data.byteLength
    entry.stream.write(data)
  }

  async end(id: string): Promise<string> {
    const entry = this.incoming.get(id)
    if (!entry) throw new Error('Transferencia desconocida')
    this.incoming.delete(id)
    await new Promise<void>((res) => entry.stream.end(() => res()))
    if (entry.failed || entry.written !== entry.size) {
      await unlink(entry.path).catch(() => undefined)
      throw entry.failed ?? new Error(`Archivo incompleto (${entry.written} de ${entry.size} bytes)`)
    }
    log.info(`Archivo guardado en ${entry.path}`)
    return entry.path
  }

  async cancel(id: string): Promise<void> {
    const entry = this.incoming.get(id)
    if (!entry) return
    this.incoming.delete(id)
    entry.stream.destroy()
    await unlink(entry.path).catch(() => undefined)
  }

  /** Cancela todas las recepciones en curso (fin de sesión o cierre de la app). */
  async cancelAll(): Promise<void> {
    await Promise.all([...this.incoming.keys()].map((id) => this.cancel(id)))
  }

  /** Solo se permite mostrar archivos que estén dentro de la carpeta de recepción. */
  isInside(path: string): boolean {
    const dir = resolve(this.directory) + sep
    return resolve(path).startsWith(dir)
  }
}
