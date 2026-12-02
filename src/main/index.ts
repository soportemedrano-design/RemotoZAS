import { hostname } from 'node:os'
import { join } from 'node:path'
import { app, BrowserWindow, globalShortcut, session } from 'electron'
import { EMERGENCY_SHORTCUT, IPC } from '@shared/ipc'
import { DEFAULT_SIGNALING_URL } from '@shared/signaling'
import { ClipboardWatcher } from './clipboard-watch'
import { ConfigStore, isValidSignalingUrl } from './config-store'
import { FileReceiver } from './file-receiver'
import { UnattendedService } from './unattended'
import { loadInputController } from './input'
import { registerIpcHandlers } from './ipc'
import { log } from './logger'
import { RemoteControlService } from './remote-control'
import { ScreenCaptureService } from './screen-capture'
import { createMainWindow, requestAttention } from './window'

// ---------------------------------------------------------------------------
// Perfil: permite ejecutar varias instancias en el mismo equipo (pruebas locales),
// cada una con su propia carpeta de datos y, por tanto, su propio ID.
// Debe resolverse ANTES de pedir el bloqueo de instancia única.
// ---------------------------------------------------------------------------
function resolveProfile(): string | null {
  const raw = process.env.REMOTOZAS_PROFILE?.trim()
  if (!raw) return null
  const clean = raw.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32)
  return clean || null
}

// ---------------------------------------------------------------------------
// Captura en Windows: Windows Graphics Capture (WGC, el capturador por defecto de
// Chromium) falla con "NotReadableError: Could not start video source" en algunos
// adaptadores (p. ej. VMware SVGA 3D). Sin WGC, Chromium usa DXGI con respaldo GDI,
// que funciona en todos los casos probados. REMOTOZAS_CAPTURER=wgc lo reactiva.
// Debe configurarse antes de `app.whenReady()`.
// ---------------------------------------------------------------------------
if (process.platform === 'win32' && process.env.REMOTOZAS_CAPTURER?.trim().toLowerCase() !== 'wgc') {
  app.commandLine.appendSwitch('disable-features', 'AllowWgcScreenCapturer,AllowWgcWindowCapturer,AllowWgcZeroHz')
}

const profile = resolveProfile()
app.setName('RemotoZAS')
app.setPath('userData', join(app.getPath('appData'), profile ? `RemotoZAS-${profile}` : 'RemotoZAS'))

const ALLOWED_PERMISSIONS = new Set(['media', 'display-capture', 'clipboard-sanitized-write', 'fullscreen'])

let mainWindow: BrowserWindow | null = null

async function bootstrap(): Promise<void> {
  const config = await ConfigStore.load(app.getPath('userData'), {
    deviceName: profile ? `${hostname()} (${profile})` : hostname()
  })
  log.info(`ID de este puesto: ${config.get().id}${profile ? ` [perfil ${profile}]` : ''}`)

  const capture = new ScreenCaptureService()
  const remote = new RemoteControlService(loadInputController(), capture)

  const ses = session.defaultSession
  capture.install(ses, () => remote.hasSession())
  ses.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(ALLOWED_PERMISSIONS.has(permission))
  })
  ses.setPermissionCheckHandler((_wc, permission) => ALLOWED_PERMISSIONS.has(permission))

  const envUrl = process.env.REMOTOZAS_SIGNALING_URL?.trim()
  if (envUrl && !isValidSignalingUrl(envUrl)) {
    log.warn(`REMOTOZAS_SIGNALING_URL inválida ("${envUrl}"); se ignora`)
  }

  const clipboardWatcher = new ClipboardWatcher((text) => {
    mainWindow?.webContents.send(IPC.clipboardChanged, text)
  })
  const downloadDir = process.env.REMOTOZAS_DOWNLOAD_DIR?.trim() || join(app.getPath('downloads'), 'RemotoZAS')
  const files = new FileReceiver(downloadDir)

  registerIpcHandlers({
    getWindow: () => mainWindow,
    config,
    capture,
    remote,
    unattended: new UnattendedService(config),
    clipboardWatcher,
    files,
    profile,
    resolveSignalingUrl: () =>
      envUrl && isValidSignalingUrl(envUrl) ? envUrl : config.get().signalingUrl ?? DEFAULT_SIGNALING_URL
  })

  const registered = globalShortcut.register(EMERGENCY_SHORTCUT, () => {
    if (remote.revoke()) {
      log.warn('Control remoto revocado con el atajo de emergencia')
      mainWindow?.webContents.send(IPC.hostControlRevoked)
    }
  })
  if (!registered) log.warn(`No se pudo registrar el atajo de emergencia ${EMERGENCY_SHORTCUT}`)

  mainWindow = createMainWindow(profile ? `RemotoZAS — ${profile}` : 'RemotoZAS')
  mainWindow.on('closed', () => {
    mainWindow = null
    remote.setSession(null)
    clipboardWatcher.setWatching(false)
    void files.cancelAll()
  })

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      mainWindow = createMainWindow(profile ? `RemotoZAS — ${profile}` : 'RemotoZAS')
    }
  })

  app.on('will-quit', () => {
    globalShortcut.unregisterAll()
    remote.setSession(null)
    clipboardWatcher.setWatching(false)
    void files.cancelAll()
  })
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow) requestAttention(mainWindow)
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })

  app
    .whenReady()
    .then(bootstrap)
    .catch((err: unknown) => {
      log.error('Fallo al iniciar RemotoZAS', err)
      app.exit(1)
    })
}
