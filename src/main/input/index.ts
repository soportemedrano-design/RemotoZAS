import type { InputBackendName } from '@shared/ipc'
import { log } from '../logger'
import { createNutBackend } from './nut-backend'
import { createRobotBackend } from './robot-backend'
import type { InputBackend, InputController } from './types'

export type { InputController, ScreenPoint } from './types'

type Loader = { name: Exclude<InputBackendName, 'none'>; create: () => InputBackend }

const LOADERS: Loader[] = [
  { name: 'nut-js', create: createNutBackend },
  { name: 'robotjs', create: createRobotBackend }
]

function fromBackend(backend: InputBackend): InputController {
  return {
    available: true,
    backend: backend.name,
    moveMouse: (p) => backend.moveMouse(p),
    mouseToggle: (b, d) => backend.mouseToggle(b, d),
    scroll: (dx, dy) => backend.scroll(dx, dy),
    keyToggle: (c, d) => backend.keyToggle(c, d)
  }
}

/** Controlador nulo: la app funciona (solo visualización) aunque no haya binarios nativos. */
function unavailable(reason: string): InputController {
  return {
    available: false,
    backend: 'none',
    reason,
    moveMouse: async () => undefined,
    mouseToggle: async () => undefined,
    scroll: async () => undefined,
    keyToggle: async () => false
  }
}

/**
 * Carga el primer motor de entrada disponible: nut-js → robotjs → ninguno.
 * La variable REMOTOZAS_INPUT_BACKEND (nut-js | robotjs | none) fuerza uno concreto.
 */
export function loadInputController(): InputController {
  const forced = process.env.REMOTOZAS_INPUT_BACKEND?.trim().toLowerCase()
  if (forced === 'none') {
    log.info('Control remoto desactivado por REMOTOZAS_INPUT_BACKEND=none')
    return unavailable('Desactivado por configuración (REMOTOZAS_INPUT_BACKEND=none).')
  }

  const candidates = forced ? LOADERS.filter((l) => l.name === forced) : LOADERS
  if (candidates.length === 0) {
    log.warn(`REMOTOZAS_INPUT_BACKEND desconocido: "${forced}"`)
    return unavailable(`Motor de entrada desconocido: ${forced}`)
  }

  const errors: string[] = []
  for (const loader of candidates) {
    try {
      const backend = loader.create()
      log.info(`Motor de entrada cargado: ${backend.name}`)
      return fromBackend(backend)
    } catch (err) {
      const message = err instanceof Error ? err.message.split('\n')[0] ?? err.message : String(err)
      errors.push(`${loader.name}: ${message}`)
    }
  }

  const reason = `No hay motor de entrada nativo disponible (${errors.join('; ')}). Solo se permitirá ver la pantalla.`
  log.warn(reason)
  return unavailable(reason)
}
