import { MAX_WHEEL_STEPS, type MouseButton } from '@shared/input'

/**
 * Convierte la posición del puntero sobre un <video> con `object-fit: contain`
 * en coordenadas relativas (0..1) de la imagen real, descontando las bandas negras.
 * Devuelve `null` si el puntero está fuera de la imagen o aún no hay vídeo.
 */
export function relativeVideoPosition(
  video: HTMLVideoElement,
  clientX: number,
  clientY: number
): { x: number; y: number } | null {
  const vw = video.videoWidth
  const vh = video.videoHeight
  if (vw === 0 || vh === 0) return null

  const rect = video.getBoundingClientRect()
  const scale = Math.min(rect.width / vw, rect.height / vh)
  const drawnW = vw * scale
  const drawnH = vh * scale
  const offsetX = rect.left + (rect.width - drawnW) / 2
  const offsetY = rect.top + (rect.height - drawnH) / 2

  const x = (clientX - offsetX) / drawnW
  const y = (clientY - offsetY) / drawnH
  if (x < 0 || x > 1 || y < 0 || y > 1) return null
  return { x, y }
}

/** `PointerEvent.button` → botón remoto. */
export function toMouseButton(button: number): MouseButton | null {
  switch (button) {
    case 0:
      return 'left'
    case 1:
      return 'middle'
    case 2:
      return 'right'
    default:
      return null
  }
}

const PIXELS_PER_STEP = 100
const LINES_PER_STEP = 3

/**
 * Acumula desplazamientos de rueda (en píxeles, líneas o páginas) y los convierte
 * en pasos enteros, conservando el resto para los trackpads de alta resolución.
 */
export class WheelAccumulator {
  private accX = 0
  private accY = 0

  push(event: WheelEvent): { dx: number; dy: number } | null {
    let fx = event.deltaX
    let fy = event.deltaY
    if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) {
      fx = (fx / LINES_PER_STEP) * PIXELS_PER_STEP
      fy = (fy / LINES_PER_STEP) * PIXELS_PER_STEP
    } else if (event.deltaMode === WheelEvent.DOM_DELTA_PAGE) {
      fx *= PIXELS_PER_STEP * 3
      fy *= PIXELS_PER_STEP * 3
    }
    this.accX += fx
    this.accY += fy

    const dx = Math.trunc(this.accX / PIXELS_PER_STEP)
    const dy = Math.trunc(this.accY / PIXELS_PER_STEP)
    if (dx === 0 && dy === 0) return null
    this.accX -= dx * PIXELS_PER_STEP
    this.accY -= dy * PIXELS_PER_STEP

    const clamp = (v: number): number => Math.max(-MAX_WHEEL_STEPS, Math.min(MAX_WHEEL_STEPS, v))
    return { dx: clamp(dx), dy: clamp(dy) }
  }

  reset(): void {
    this.accX = 0
    this.accY = 0
  }
}
