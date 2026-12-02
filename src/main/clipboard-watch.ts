import { clipboard } from 'electron'
import { MAX_CLIPBOARD_TEXT } from '@shared/channel'

const POLL_MS = 700

/**
 * Vigila el texto del portapapeles local mientras hay una sesión con portapapeles
 * compartido. Ignora los cambios provocados por el propio RemotoZAS al escribir
 * el texto recibido del otro equipo (evita bucles de eco).
 */
export class ClipboardWatcher {
  private timer: NodeJS.Timeout | null = null
  private lastKnown = ''

  constructor(private readonly onChange: (text: string) => void) {}

  setWatching(enabled: boolean): void {
    if (enabled && !this.timer) {
      // El contenido actual no se envía: solo los cambios posteriores.
      this.lastKnown = clipboard.readText()
      this.timer = setInterval(() => this.poll(), POLL_MS)
      this.timer.unref()
    } else if (!enabled && this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
  }

  /** Escribe texto recibido del otro equipo sin que vuelva a emitirse como cambio local. */
  writeRemote(text: string): void {
    if (text.length > MAX_CLIPBOARD_TEXT) return
    this.lastKnown = text
    clipboard.writeText(text)
  }

  private poll(): void {
    const text = clipboard.readText()
    if (text === this.lastKnown) return
    this.lastKnown = text
    if (text.length > 0 && text.length <= MAX_CLIPBOARD_TEXT) this.onChange(text)
  }
}
