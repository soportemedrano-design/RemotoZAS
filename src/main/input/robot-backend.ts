import type { MouseButton } from '@shared/input'
import { lookupKey } from './keymap'
import type { InputBackend } from './types'

/** Subconjunto tipado de robotjs (dependencia NO declarada; solo si el usuario la instala). */
interface RobotModule {
  moveMouse(x: number, y: number): void
  mouseToggle(down: 'down' | 'up', button: MouseButton): void
  scrollMouse(x: number, y: number): void
  keyToggle(key: string, down: 'down' | 'up'): void
  setMouseDelay(ms: number): void
  setKeyboardDelay(ms: number): void
}

export function createRobotBackend(): InputBackend {
  const robot = require('robotjs') as Partial<RobotModule>
  if (
    typeof robot.moveMouse !== 'function' ||
    typeof robot.mouseToggle !== 'function' ||
    typeof robot.scrollMouse !== 'function' ||
    typeof robot.keyToggle !== 'function'
  ) {
    throw new Error('robotjs cargado pero con una API inesperada')
  }
  const r = robot as RobotModule
  r.setMouseDelay?.(0)
  r.setKeyboardDelay?.(0)

  return {
    name: 'robotjs',

    async moveMouse(point) {
      r.moveMouse(point.x, point.y)
    },

    async mouseToggle(button, down) {
      r.mouseToggle(down ? 'down' : 'up', button)
    },

    async scroll(dx, dy) {
      // robotjs: y positivo desplaza hacia arriba, por eso se invierte.
      r.scrollMouse(dx, -dy)
    },

    async keyToggle(code, down) {
      const mapping = lookupKey(code)
      if (!mapping?.robot) return false
      r.keyToggle(mapping.robot, down ? 'down' : 'up')
      return true
    }
  }
}
