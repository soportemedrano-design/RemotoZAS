import { join } from 'node:path'
import { app, BrowserWindow, shell } from 'electron'
import { IPC } from '@shared/ipc'
import { appIcon } from './tray'

export function createMainWindow(title: string, show = true): BrowserWindow {
  const win = new BrowserWindow({
    width: 1100,
    height: 700,
    minWidth: 900,
    minHeight: 600,
    show: false,
    title,
    icon: appIcon(),
    backgroundColor: '#16181d',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
      // La sesión debe seguir viva con la ventana oculta en la bandeja.
      backgroundThrottling: false
    }
  })

  if (show) win.once('ready-to-show', () => win.show())
  win.on('focus', () => win.flashFrame(false))
  // Mantener nuestro título (con el perfil) aunque el HTML defina <title>.
  win.on('page-title-updated', (event) => event.preventDefault())

  const notifyFullscreen = (): void => {
    win.webContents.send(IPC.windowFullscreenChanged, win.isFullScreen())
  }
  win.on('enter-full-screen', notifyFullscreen)
  win.on('leave-full-screen', notifyFullscreen)

  // Ningún enlace abre ventanas nuevas dentro de la app; los https van al navegador.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (event, url) => {
    if (url !== win.webContents.getURL()) event.preventDefault()
  })

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (!app.isPackaged && devUrl) {
    void win.loadURL(devUrl)
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'))
  }

  return win
}

/** Restaura, enfoca y hace parpadear la ventana (p. ej. ante una solicitud entrante). */
export function requestAttention(win: BrowserWindow): void {
  if (win.isMinimized()) win.restore()
  if (!win.isVisible()) win.show()
  if (!win.isFocused()) win.flashFrame(true)
  win.focus()
}
