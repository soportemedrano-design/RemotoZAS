import type { MouseButton } from '@shared/input'
import { lookupKey } from './keymap'
import type { InputBackend, ScreenPoint } from './types'

/**
 * Subconjunto tipado de @nut-tree-fork/nut-js que usamos. Se declara aquí para
 * que el proyecto compile aunque la dependencia opcional no esté instalada.
 */
interface NutPointCtor {
  new (x: number, y: number): ScreenPoint
}

interface NutModule {
  mouse: {
    config: { autoDelayMs: number; mouseSpeed: number }
    setPosition(point: ScreenPoint): Promise<unknown>
    pressButton(button: number): Promise<unknown>
    releaseButton(button: number): Promise<unknown>
    scrollDown(amount: number): Promise<unknown>
    scrollUp(amount: number): Promise<unknown>
    scrollLeft(amount: number): Promise<unknown>
    scrollRight(amount: number): Promise<unknown>
  }
  keyboard: {
    config: { autoDelayMs: number }
    pressKey(...keys: number[]): Promise<unknown>
    releaseKey(...keys: number[]): Promise<unknown>
  }
  Key: Record<string, number | string>
  Button: Record<string, number | string>
  Point?: NutPointCtor
}

/**
 * En Windows, nut-js pasa la cantidad tal cual a SendInput (`mouseData`), cuya unidad
 * es 1/120 de paso de rueda (WHEEL_DELTA). Sin este factor, 3 pasos desplazan ~2 px.
 */
const WHEEL_STEP_UNITS = process.platform === 'win32' ? 120 : 1

function enumValue(source: Record<string, number | string>, name: string): number | undefined {
  const value = source[name]
  return typeof value === 'number' ? value : undefined
}

export function createNutBackend(): InputBackend {
  // require dinámico: el módulo es externo y opcional (binario nativo).
  const mod = require('@nut-tree-fork/nut-js') as Partial<NutModule>
  if (!mod.mouse || !mod.keyboard || !mod.Key || !mod.Button) {
    throw new Error('@nut-tree-fork/nut-js cargado pero con una API inesperada')
  }
  const { mouse, keyboard, Key, Button, Point } = mod as NutModule

  mouse.config.autoDelayMs = 0
  mouse.config.mouseSpeed = 100_000
  keyboard.config.autoDelayMs = 0

  const buttons: Record<MouseButton, number> = {
    left: enumValue(Button, 'LEFT') ?? 0,
    middle: enumValue(Button, 'MIDDLE') ?? 1,
    right: enumValue(Button, 'RIGHT') ?? 2
  }

  const makePoint = (p: ScreenPoint): ScreenPoint => (Point ? new Point(p.x, p.y) : { x: p.x, y: p.y })

  return {
    name: 'nut-js',

    async moveMouse(point) {
      await mouse.setPosition(makePoint(point))
    },

    async mouseToggle(button, down) {
      if (down) await mouse.pressButton(buttons[button])
      else await mouse.releaseButton(buttons[button])
    },

    async scroll(dx, dy) {
      if (dy > 0) await mouse.scrollDown(dy * WHEEL_STEP_UNITS)
      else if (dy < 0) await mouse.scrollUp(-dy * WHEEL_STEP_UNITS)
      if (dx > 0) await mouse.scrollRight(dx * WHEEL_STEP_UNITS)
      else if (dx < 0) await mouse.scrollLeft(-dx * WHEEL_STEP_UNITS)
    },

    async keyToggle(code, down) {
      const mapping = lookupKey(code)
      if (!mapping) return false
      const key = enumValue(Key, mapping.nut)
      if (key === undefined) return false
      if (down) await keyboard.pressKey(key)
      else await keyboard.releaseKey(key)
      return true
    }
  }
}
