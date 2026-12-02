import { randomBytes, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from 'node:crypto'
import { MAX_PASSWORD_LENGTH } from '@shared/channel'
import {
  MIN_UNATTENDED_PASSWORD,
  type UnattendedConfig,
  type UnattendedStatus,
  type UnattendedVerifyResult
} from '@shared/ipc'
import type { ConfigStore } from './config-store'
import { log } from './logger'

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 32 } as const
/** Fallos permitidos dentro de la ventana antes de bloquear. */
const MAX_FAILURES = 5
const FAILURE_WINDOW_MS = 10 * 60_000
const LOCKOUT_MS = 10 * 60_000

function scrypt(password: string, salt: Buffer, keylen: number, options: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCb(password, salt, keylen, options, (err, key) => (err ? reject(err) : resolve(key)))
  })
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  const key = await scrypt(password, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p })
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64'), key.toString('base64')].join('$')
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$')
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false
  const [, n, r, p, saltB64, keyB64] = parts
  const expected = Buffer.from(keyB64 ?? '', 'base64')
  if (expected.length === 0) return false
  const actual = await scrypt(password, Buffer.from(saltB64 ?? '', 'base64'), expected.length, {
    N: Number(n),
    r: Number(r),
    p: Number(p)
  })
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

/**
 * Acceso desatendido: contraseña (hash scrypt en config.json) con bloqueo
 * temporal tras fallos repetidos para frenar ataques de fuerza bruta.
 */
export class UnattendedService {
  private failures: number[] = []
  private lockedUntil = 0

  constructor(private readonly config: ConfigStore) {}

  status(): UnattendedStatus {
    const u = this.config.get().unattended
    return {
      enabled: u.enabled,
      hasPassword: u.passwordHash !== null,
      allowControl: u.allowControl,
      lockedUntil: this.lockedUntil > Date.now() ? this.lockedUntil : null
    }
  }

  async configure(input: UnattendedConfig): Promise<UnattendedStatus> {
    const current = this.config.get().unattended
    let passwordHash = current.passwordHash

    if (input.password !== undefined) {
      if (input.password.length < MIN_UNATTENDED_PASSWORD || input.password.length > MAX_PASSWORD_LENGTH) {
        throw new Error(`La contraseña debe tener entre ${MIN_UNATTENDED_PASSWORD} y ${MAX_PASSWORD_LENGTH} caracteres.`)
      }
      passwordHash = await hashPassword(input.password)
      this.failures = []
      this.lockedUntil = 0
    }
    if (input.enabled && passwordHash === null) {
      throw new Error('Define una contraseña antes de activar el acceso desatendido.')
    }

    await this.config.update({
      unattended: { enabled: input.enabled, allowControl: input.allowControl, passwordHash }
    })
    log.info(
      `Acceso desatendido ${input.enabled ? 'activado' : 'desactivado'}` +
        `${input.password !== undefined ? ' (contraseña actualizada)' : ''}`
    )
    return this.status()
  }

  async verify(peerId: string, password: string): Promise<UnattendedVerifyResult> {
    const u = this.config.get().unattended
    const now = Date.now()

    if (!u.enabled || !u.passwordHash) {
      return { ok: false, reason: 'disabled', allowControl: false }
    }
    if (this.lockedUntil > now) {
      log.warn(`Acceso desatendido bloqueado: intento de ${peerId} rechazado sin verificar`)
      return { ok: false, reason: 'locked', allowControl: false }
    }

    const ok = password.length <= MAX_PASSWORD_LENGTH && (await verifyPassword(password, u.passwordHash))
    if (ok) {
      this.failures = []
      log.info(`Acceso desatendido concedido a ${peerId}`)
      return { ok: true, allowControl: u.allowControl }
    }

    this.failures = [...this.failures.filter((t) => now - t < FAILURE_WINDOW_MS), now]
    log.warn(`Contraseña incorrecta de ${peerId} (${this.failures.length}/${MAX_FAILURES})`)
    if (this.failures.length >= MAX_FAILURES) {
      this.lockedUntil = now + LOCKOUT_MS
      this.failures = []
      log.warn(`Acceso desatendido bloqueado durante ${LOCKOUT_MS / 60_000} minutos por fallos repetidos`)
      return { ok: false, reason: 'locked', allowControl: false }
    }
    return { ok: false, reason: 'invalid', allowControl: false }
  }
}
