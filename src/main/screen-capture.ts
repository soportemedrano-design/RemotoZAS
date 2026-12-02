import { desktopCapturer, screen, type DesktopCapturerSource, type Display, type Session } from 'electron'
import type { ScreenSource } from '@shared/ipc'
import { log } from './logger'

function findDisplay(displayId: string, displays: Display[]): Display | undefined {
  if (!displayId) return undefined
  return displays.find((d) => String(d.id) === displayId)
}

/**
 * Captura de pantalla con `desktopCapturer` en el proceso main.
 *
 * El renderer llama a `navigator.mediaDevices.getDisplayMedia()` y este servicio
 * responde (vía `setDisplayMediaRequestHandler`) con la pantalla seleccionada,
 * sin selector del sistema. Solo se entrega la pantalla si `canCapture()` es
 * verdadero, es decir, si el usuario local aceptó una sesión.
 */
export class ScreenCaptureService {
  /** Fuente elegida por el usuario (null = pantalla principal). */
  private selectedSourceId: string | null = null
  /** Monitor que se está transmitiendo ahora; se usa para mapear coordenadas. */
  private activeDisplayId: string | null = null

  install(ses: Session, canCapture: () => boolean): void {
    ses.setDisplayMediaRequestHandler(
      (_request, callback) => {
        if (!canCapture()) {
          log.warn('Solicitud de captura rechazada: no hay ninguna sesión aceptada')
          callback({})
          return
        }
        desktopCapturer
          .getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } })
          .then((sources) => {
            const chosen = this.pickSource(sources)
            if (!chosen) {
              log.warn('No se encontró ninguna pantalla para capturar')
              callback({})
              return
            }
            this.activeDisplayId = chosen.display_id || null
            log.info(`Capturando ${chosen.name} (display ${chosen.display_id || 'desconocido'})`)
            callback({ video: chosen })
          })
          .catch((err: unknown) => {
            log.error('Error obteniendo fuentes de captura', err)
            callback({})
          })
      },
      { useSystemPicker: false }
    )
  }

  async listSources(): Promise<ScreenSource[]> {
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: 320, height: 180 },
      fetchWindowIcons: false
    })
    const displays = screen.getAllDisplays()
    const primary = screen.getPrimaryDisplay()
    const selected = this.pickSource(sources)

    return sources.map((source, index) => {
      const display = findDisplay(source.display_id, displays)
      const isPrimary = display?.id === primary.id
      return {
        id: source.id,
        name: `Pantalla ${index + 1}${isPrimary ? ' (principal)' : ''}`,
        displayId: source.display_id || null,
        isPrimary,
        width: display?.size.width ?? 0,
        height: display?.size.height ?? 0,
        thumbnail: source.thumbnail.isEmpty() ? '' : source.thumbnail.toDataURL(),
        selected: source.id === selected?.id
      }
    })
  }

  async selectSource(id: string): Promise<ScreenSource | null> {
    const sources = await this.listSources()
    const match = sources.find((s) => s.id === id)
    if (!match) return null
    this.selectedSourceId = id
    log.info(`Pantalla seleccionada para compartir: ${match.name}`)
    return { ...match, selected: true }
  }

  async getSelectedSource(): Promise<ScreenSource | null> {
    const sources = await this.listSources()
    return sources.find((s) => s.selected) ?? null
  }

  /** Monitor cuyas coordenadas corresponden al vídeo transmitido. */
  getCaptureDisplay(): Display {
    const displays = screen.getAllDisplays()
    if (this.activeDisplayId) {
      const active = findDisplay(this.activeDisplayId, displays)
      if (active) return active
    }
    return screen.getPrimaryDisplay()
  }

  /** Olvida el monitor activo al terminar la sesión. */
  resetCapture(): void {
    this.activeDisplayId = null
  }

  private pickSource(sources: DesktopCapturerSource[]): DesktopCapturerSource | undefined {
    if (this.selectedSourceId) {
      const selected = sources.find((s) => s.id === this.selectedSourceId)
      if (selected) return selected
    }
    const primaryId = String(screen.getPrimaryDisplay().id)
    return sources.find((s) => s.display_id === primaryId) ?? sources[0]
  }
}
