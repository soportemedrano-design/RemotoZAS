import { randomInt } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { isValidPeerId } from '@shared/signaling'
import { log } from './logger'

export interface UnattendedSettings {
  enabled: boolean
  allowControl: boolean
  /** Hash scrypt de la contraseña ("scrypt$N$r$p$salt$hash", base64). Nunca sale del main. */
  passwordHash: string | null
}

export interface AppConfig {
  /** ID de 9 dígitos de este puesto. */
  id: string
  deviceName: string
  /** URL de señalización elegida por el usuario (null = valor por defecto). */
  signalingUrl: string | null
  unattended: UnattendedSettings
  /** Al cerrar la ventana, seguir en la bandeja del sistema. */
  closeToTray: boolean
}

const DEFAULT_UNATTENDED: UnattendedSettings = { enabled: false, allowControl: true, passwordHash: null }

function parseUnattended(value: unknown): UnattendedSettings {
  if (typeof value !== 'object' || value === null) return { ...DEFAULT_UNATTENDED }
  const v = value as Record<string, unknown>
  const passwordHash = typeof v.passwordHash === 'string' && v.passwordHash.startsWith('scrypt$') ? v.passwordHash : null
  return {
    // Sin contraseña no puede estar activado.
    enabled: v.enabled === true && passwordHash !== null,
    allowControl: v.allowControl !== false,
    passwordHash
  }
}

const MAX_DEVICE_NAME = 64

/** ID aleatorio de 9 dígitos sin cero inicial (100 000 000 – 999 999 999). */
export function generatePeerId(): string {
  return String(randomInt(100_000_000, 1_000_000_000))
}

export function isValidSignalingUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 512) return false
  try {
    const url = new URL(value)
    return url.protocol === 'ws:' || url.protocol === 'wss:'
  } catch {
    return false
  }
}

/** Configuración persistida en `<userData>/config.json` con escritura atómica. */
export class ConfigStore {
  private writeChain: Promise<void> = Promise.resolve()

  private constructor(
    private readonly file: string,
    private data: AppConfig
  ) {}

  static async load(directory: string, defaults: { deviceName: string }): Promise<ConfigStore> {
    const file = join(directory, 'config.json')
    let raw: Record<string, unknown> = {}

    try {
      const parsed: unknown = JSON.parse(await readFile(file, 'utf8'))
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
        raw = parsed as Record<string, unknown>
      } else {
        log.warn(`${file} no contiene un objeto JSON; se regenerará`)
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        log.warn(`No se pudo leer ${file}; se regenerará (${(err as Error).message})`)
      }
    }

    const storedName = typeof raw.deviceName === 'string' ? raw.deviceName.trim() : ''
    const data: AppConfig = {
      id: typeof raw.id === 'string' && isValidPeerId(raw.id) ? raw.id : generatePeerId(),
      deviceName: storedName ? storedName.slice(0, MAX_DEVICE_NAME) : defaults.deviceName.slice(0, MAX_DEVICE_NAME),
      signalingUrl: isValidSignalingUrl(raw.signalingUrl) ? raw.signalingUrl : null,
      unattended: parseUnattended(raw.unattended),
      closeToTray: raw.closeToTray !== false
    }

    const store = new ConfigStore(file, data)
    const changed =
      raw.id !== data.id ||
      raw.deviceName !== data.deviceName ||
      (raw.signalingUrl ?? null) !== data.signalingUrl ||
      JSON.stringify(raw.unattended ?? null) !== JSON.stringify(data.unattended) ||
      raw.closeToTray !== data.closeToTray
    if (changed) {
      if (raw.id !== data.id) log.info(`Nuevo ID de puesto generado: ${data.id}`)
      await store.save()
    }
    return store
  }

  get(): Readonly<AppConfig> {
    return this.data
  }

  async update(patch: Partial<AppConfig>): Promise<Readonly<AppConfig>> {
    this.data = { ...this.data, ...patch }
    await this.save()
    return this.data
  }

  private save(): Promise<void> {
    const snapshot = JSON.stringify(this.data, null, 2)
    this.writeChain = this.writeChain
      .catch(() => undefined)
      .then(async () => {
        await mkdir(dirname(this.file), { recursive: true })
        const tmp = `${this.file}.tmp`
        await writeFile(tmp, snapshot, 'utf8')
        await rename(tmp, this.file)
      })
    return this.writeChain
  }
}
