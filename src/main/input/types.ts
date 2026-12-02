import type { MouseButton } from '@shared/input'
import type { InputBackendName } from '@shared/ipc'

export interface ScreenPoint {
  x: number
  y: number
}

/** Operaciones mínimas que debe ofrecer un motor de inyección de entrada. */
export interface InputBackend {
  readonly name: Exclude<InputBackendName, 'none'>
  moveMouse(point: ScreenPoint): Promise<void>
  mouseToggle(button: MouseButton, down: boolean): Promise<void>
  /** Pasos de rueda: dy > 0 desplaza hacia abajo, dx > 0 hacia la derecha. */
  scroll(dx: number, dy: number): Promise<void>
  /** Devuelve `false` si la tecla no está soportada por este backend. */
  keyToggle(code: string, down: boolean): Promise<boolean>
}

export interface InputController {
  readonly available: boolean
  readonly backend: InputBackendName
  readonly reason?: string
  moveMouse(point: ScreenPoint): Promise<void>
  mouseToggle(button: MouseButton, down: boolean): Promise<void>
  scroll(dx: number, dy: number): Promise<void>
  keyToggle(code: string, down: boolean): Promise<boolean>
}
