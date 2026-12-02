import { screen, type Display } from 'electron'
import type { MouseButton, RemoteInputEvent } from '@shared/input'
import type { HostSessionState, InputCapabilities } from '@shared/ipc'
import type { InputController, ScreenPoint } from './input'
import { log } from './logger'
import type { ScreenCaptureService } from './screen-capture'

const MAX_QUEUE = 256
const WARN_INTERVAL_MS = 5_000

function clampUnit(value: number): number {
  return Math.min(1, Math.max(0, value))
}

/** Convierte coordenadas relativas (0..1) del monitor capturado a píxeles del sistema. */
export function toScreenPoint(display: Display, x: number, y: number): ScreenPoint {
  const { bounds } = display
  const dip = {
    x: Math.round(bounds.x + clampUnit(x) * Math.max(0, bounds.width - 1)),
    y: Math.round(bounds.y + clampUnit(y) * Math.max(0, bounds.height - 1))
  }
  // En Windows/Linux los motores nativos trabajan en píxeles físicos; Electron usa DIP.
  if (process.platform === 'win32' || process.platform === 'linux') {
    return screen.dipToScreenPoint(dip)
  }
  return dip
}

/**
 * Ejecuta en el host los eventos de ratón/teclado que llegan del visor.
 *
 * Garantías de seguridad:
 *  - Nada se ejecuta si no hay una sesión aceptada con `allowControl = true`.
 *  - Al terminar la sesión o revocar el control se sueltan todas las teclas y botones.
 *  - Los eventos se ejecutan en orden; los movimientos consecutivos se fusionan
 *    para no acumular latencia.
 */
export class RemoteControlService {
  private state: HostSessionState | null = null
  private readonly queue: RemoteInputEvent[] = []
  private processing = false
  private readonly pressedKeys = new Set<string>()
  private readonly pressedButtons = new Set<MouseButton>()
  private lastWarnAt = 0

  constructor(
    private readonly input: InputController,
    private readonly capture: ScreenCaptureService
  ) {}

  capabilities(): InputCapabilities {
    // Ctrl+Alt+Supr real necesita SendSAS desde un servicio SYSTEM, que esta versión no instala.
    const caps: InputCapabilities = { available: this.input.available, backend: this.input.backend, sas: false }
    if (this.input.reason) caps.reason = this.input.reason
    return caps
  }

  hasSession(): boolean {
    return this.state !== null
  }

  isControlAllowed(): boolean {
    return this.state?.allowControl === true && this.input.available
  }

  setSession(state: HostSessionState | null): void {
    const previous = this.state
    this.state = state ? { ...state } : null

    if (!state) {
      if (previous) log.info(`Sesión de host ${previous.sessionId} finalizada`)
      this.capture.resetCapture()
      this.releaseAll()
      return
    }
    if (!previous || previous.sessionId !== state.sessionId) {
      log.info(`Sesión de host ${state.sessionId} con ${state.peerId} (control ${state.allowControl ? 'sí' : 'no'})`)
    }
    if (!state.allowControl) this.releaseAll()
  }

  setControlAllowed(allowed: boolean): void {
    if (!this.state) return
    if (this.state.allowControl !== allowed) {
      log.info(`Control remoto ${allowed ? 'habilitado' : 'deshabilitado'} por el usuario local`)
    }
    this.state.allowControl = allowed
    if (!allowed) this.releaseAll()
  }

  /** Atajo de emergencia. Devuelve `true` si había control activo que revocar. */
  revoke(): boolean {
    if (!this.state?.allowControl) return false
    this.setControlAllowed(false)
    return true
  }

  handle(event: RemoteInputEvent): void {
    if (!this.isControlAllowed()) return

    if (event.t === 'release-all') {
      this.releaseAll()
      return
    }
    if (event.t === 'move') {
      const last = this.queue[this.queue.length - 1]
      if (last?.t === 'move') {
        this.queue[this.queue.length - 1] = event
        return
      }
      if (this.queue.length >= MAX_QUEUE) return
    } else if (this.queue.length >= MAX_QUEUE * 2) {
      // Cola saturada incluso para eventos importantes: soltamos todo para no dejar teclas pulsadas.
      this.warn('Cola de entrada saturada; se descartan eventos')
      this.releaseAll()
      return
    }

    this.queue.push(event)
    void this.drain()
  }

  /** Suelta todas las teclas y botones que el visor dejó pulsados. */
  releaseAll(): void {
    this.queue.length = 0
    const keys = [...this.pressedKeys]
    const buttons = [...this.pressedButtons]
    this.pressedKeys.clear()
    this.pressedButtons.clear()
    if (keys.length === 0 && buttons.length === 0) return

    void (async () => {
      for (const code of keys) {
        await this.input.keyToggle(code, false).catch((err: unknown) => this.warn(`No se pudo soltar ${code}`, err))
      }
      for (const button of buttons) {
        await this.input
          .mouseToggle(button, false)
          .catch((err: unknown) => this.warn(`No se pudo soltar el botón ${button}`, err))
      }
    })()
  }

  private async drain(): Promise<void> {
    if (this.processing) return
    this.processing = true
    try {
      for (let event = this.queue.shift(); event; event = this.queue.shift()) {
        if (!this.isControlAllowed()) {
          this.queue.length = 0
          break
        }
        try {
          await this.execute(event)
        } catch (err) {
          this.warn(`Fallo ejecutando evento '${event.t}'`, err)
        }
      }
    } finally {
      this.processing = false
    }
  }

  private async execute(event: RemoteInputEvent): Promise<void> {
    switch (event.t) {
      case 'move': {
        await this.input.moveMouse(toScreenPoint(this.capture.getCaptureDisplay(), event.x, event.y))
        break
      }
      case 'button': {
        await this.input.moveMouse(toScreenPoint(this.capture.getCaptureDisplay(), event.x, event.y))
        await this.input.mouseToggle(event.button, event.down)
        if (event.down) this.pressedButtons.add(event.button)
        else this.pressedButtons.delete(event.button)
        break
      }
      case 'wheel': {
        await this.input.scroll(event.dx, event.dy)
        break
      }
      case 'key': {
        // Ignora "keyup" de teclas que nunca se pulsaron aquí (p. ej. tras revocar).
        if (!event.down && !this.pressedKeys.has(event.code)) break
        const supported = await this.input.keyToggle(event.code, event.down)
        if (!supported) break
        if (event.down) this.pressedKeys.add(event.code)
        else this.pressedKeys.delete(event.code)
        break
      }
      case 'combo': {
        const pressed: string[] = []
        try {
          for (const code of event.codes) {
            if (await this.input.keyToggle(code, true)) pressed.push(code)
          }
        } finally {
          for (const code of pressed.reverse()) {
            await this.input.keyToggle(code, false)
          }
        }
        break
      }
      case 'release-all': {
        this.releaseAll()
        break
      }
    }
  }

  private warn(message: string, err?: unknown): void {
    const now = Date.now()
    if (now - this.lastWarnAt < WARN_INTERVAL_MS) return
    this.lastWarnAt = now
    if (err === undefined) log.warn(message)
    else log.error(message, err)
  }
}
