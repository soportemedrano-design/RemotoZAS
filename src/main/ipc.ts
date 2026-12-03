import {
  app,
  clipboard,
  ipcMain,
  shell,
  type BrowserWindow,
  type IpcMainEvent,
  type IpcMainInvokeEvent
} from 'electron'
import { MAX_CLIPBOARD_TEXT, MAX_PASSWORD_LENGTH } from '@shared/channel'
import { parseRemoteInputEvent } from '@shared/input'
import {
  IPC,
  type AppInfo,
  type HostSessionState,
  type Identity,
  type StartupSettings,
  type UnattendedConfig
} from '@shared/ipc'
import { formatPeerId, isValidPeerId } from '@shared/signaling'
import type { ClipboardWatcher } from './clipboard-watch'
import { isValidSignalingUrl, type ConfigStore } from './config-store'
import type { FileReceiver } from './file-receiver'
import { log } from './logger'
import type { RemoteControlService } from './remote-control'
import type { ScreenCaptureService } from './screen-capture'
import type { UnattendedService } from './unattended'
import { requestAttention } from './window'

export interface IpcDependencies {
  getWindow(): BrowserWindow | null
  config: ConfigStore
  capture: ScreenCaptureService
  remote: RemoteControlService
  unattended: UnattendedService
  clipboardWatcher: ClipboardWatcher
  files: FileReceiver
  profile: string | null
  getStartup(): StartupSettings
  setStartup(settings: { openAtLogin: boolean; closeToTray: boolean }): Promise<StartupSettings>
  /** URL de señalización efectiva (variable de entorno > configuración > por defecto). */
  resolveSignalingUrl(): string
}

function parseHostSession(value: unknown): HostSessionState | null | undefined {
  if (value === null) return null
  if (typeof value !== 'object' || Array.isArray(value)) return undefined
  const v = value as Record<string, unknown>
  if (typeof v.sessionId !== 'string' || v.sessionId.length === 0 || v.sessionId.length > 64) return undefined
  if (typeof v.peerId !== 'string' || !isValidPeerId(v.peerId)) return undefined
  if (typeof v.allowControl !== 'boolean') return undefined
  return { sessionId: v.sessionId, peerId: v.peerId, allowControl: v.allowControl }
}

function parseUnattendedConfig(value: unknown): UnattendedConfig | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const v = value as Record<string, unknown>
  if (typeof v.enabled !== 'boolean' || typeof v.allowControl !== 'boolean') return null
  const config: UnattendedConfig = { enabled: v.enabled, allowControl: v.allowControl }
  if (v.password !== undefined) {
    if (typeof v.password !== 'string' || v.password.length > MAX_PASSWORD_LENGTH) return null
    config.password = v.password
  }
  return config
}

function isTransferId(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f-]{36}$/.test(value)
}

export function registerIpcHandlers(deps: IpcDependencies): void {
  const { config, capture, remote, unattended, clipboardWatcher, files } = deps

  /** Solo se atienden mensajes de la ventana principal de la app. */
  function fromMainWindow(event: IpcMainEvent | IpcMainInvokeEvent): boolean {
    const win = deps.getWindow()
    const ok = win !== null && !win.isDestroyed() && event.sender === win.webContents
    if (!ok) log.warn(`IPC ignorado de un origen no autorizado (${event.sender.getURL()})`)
    return ok
  }

  function handle<T>(channel: string, fn: (event: IpcMainInvokeEvent, ...args: unknown[]) => T | Promise<T>): void {
    ipcMain.handle(channel, async (event, ...args: unknown[]) => {
      if (!fromMainWindow(event)) throw new Error('Origen IPC no autorizado')
      return fn(event, ...args)
    })
  }

  // ------------------------------------------------------------- app y ajustes
  handle(IPC.appGetInfo, (): AppInfo => ({
    name: 'RemotoZAS',
    version: app.getVersion(),
    platform: process.platform,
    electron: process.versions.electron,
    profile: deps.profile,
    deviceName: config.get().deviceName,
    packaged: app.isPackaged
  }))

  handle(IPC.appGetStartup, () => deps.getStartup())

  handle(IPC.appSetStartup, (_event, value) => {
    if (typeof value !== 'object' || value === null) throw new Error('Ajustes inválidos')
    const v = value as Record<string, unknown>
    if (typeof v.openAtLogin !== 'boolean' || typeof v.closeToTray !== 'boolean') throw new Error('Ajustes inválidos')
    return deps.setStartup({ openAtLogin: v.openAtLogin, closeToTray: v.closeToTray })
  })

  handle(IPC.identityGet, (): Identity => {
    const { id } = config.get()
    return { id, formatted: formatPeerId(id) }
  })

  handle(IPC.settingsGetSignalingUrl, () => deps.resolveSignalingUrl())

  handle(IPC.settingsSetSignalingUrl, async (_event, url) => {
    if (!isValidSignalingUrl(url)) throw new Error('La URL debe empezar por ws:// o wss://')
    await config.update({ signalingUrl: url })
    return deps.resolveSignalingUrl()
  })

  // ------------------------------------------------------------------ pantallas
  handle(IPC.screenListSources, () => capture.listSources())

  handle(IPC.screenSelectSource, (_event, id) => {
    if (typeof id !== 'string' || id.length === 0 || id.length > 256) throw new Error('ID de pantalla inválido')
    return capture.selectSource(id)
  })

  handle(IPC.screenGetSelectedSource, () => capture.getSelectedSource())

  // ---------------------------------------------------------- sesión de host
  handle(IPC.hostSetSession, async (_event, value) => {
    const state = parseHostSession(value)
    if (state === undefined) throw new Error('Estado de sesión inválido')
    remote.setSession(state)
    if (state !== null) {
      // Una sesión nunca transcurre oculta: si la ventana está en la bandeja, se muestra sin robar el foco.
      const win = deps.getWindow()
      if (win && !win.isVisible()) win.showInactive()
    }
    if (state === null) {
      clipboardWatcher.setWatching(false)
      await files.cancelAll()
    }
  })

  handle(IPC.hostSetControlAllowed, (_event, allowed) => {
    if (typeof allowed !== 'boolean') throw new Error('Valor inválido')
    remote.setControlAllowed(allowed)
  })

  handle(IPC.inputGetCapabilities, () => remote.capabilities())

  // Canal de alta frecuencia: `send` sin respuesta, validación estricta y descarte silencioso.
  ipcMain.on(IPC.inputEvent, (event, payload: unknown) => {
    if (!fromMainWindow(event)) return
    const parsed = parseRemoteInputEvent(payload)
    if (parsed) remote.handle(parsed)
  })

  // ------------------------------------------------------------------ ventana
  handle(IPC.windowSetFullscreen, (_event, fullscreen) => {
    const win = deps.getWindow()
    if (!win || typeof fullscreen !== 'boolean') return false
    win.setFullScreen(fullscreen)
    return fullscreen
  })

  handle(IPC.windowToggleFullscreen, () => {
    const win = deps.getWindow()
    if (!win) return false
    const next = !win.isFullScreen()
    win.setFullScreen(next)
    return next
  })

  ipcMain.on(IPC.windowRequestAttention, (event) => {
    if (!fromMainWindow(event)) return
    const win = deps.getWindow()
    if (win) requestAttention(win)
  })

  // -------------------------------------------------------------- portapapeles
  handle(IPC.clipboardWriteText, (_event, text) => {
    if (typeof text !== 'string' || text.length > MAX_CLIPBOARD_TEXT) throw new Error('Texto inválido')
    // Pasa por el vigilante para que no se reenvíe como un cambio local (eco).
    clipboardWatcher.writeRemote(text)
  })

  handle(IPC.clipboardReadText, () => clipboard.readText().slice(0, MAX_CLIPBOARD_TEXT))

  handle(IPC.clipboardSetWatching, (_event, enabled) => {
    if (typeof enabled !== 'boolean') throw new Error('Valor inválido')
    clipboardWatcher.setWatching(enabled)
  })

  // -------------------------------------------------------- acceso desatendido
  handle(IPC.unattendedGetStatus, () => unattended.status())

  handle(IPC.unattendedConfigure, (_event, value) => {
    const parsed = parseUnattendedConfig(value)
    if (!parsed) throw new Error('Configuración inválida')
    return unattended.configure(parsed)
  })

  handle(IPC.unattendedVerify, (_event, peerId, password) => {
    if (typeof peerId !== 'string' || !isValidPeerId(peerId)) throw new Error('ID inválido')
    if (typeof password !== 'string') throw new Error('Contraseña inválida')
    return unattended.verify(peerId, password)
  })

  // ------------------------------------------------------------------ archivos
  handle(IPC.filesBegin, (_event, name, size) => {
    if (typeof name !== 'string' || typeof size !== 'number') throw new Error('Datos de archivo inválidos')
    return files.begin(name, size)
  })

  ipcMain.on(IPC.filesChunk, (event, id: unknown, data: unknown) => {
    if (!fromMainWindow(event) || !isTransferId(id)) return
    if (data instanceof Uint8Array) files.chunk(id, data)
    else if (data instanceof ArrayBuffer) files.chunk(id, new Uint8Array(data))
  })

  handle(IPC.filesEnd, (_event, id) => {
    if (!isTransferId(id)) throw new Error('Transferencia inválida')
    return files.end(id)
  })

  handle(IPC.filesCancel, (_event, id) => {
    if (!isTransferId(id)) throw new Error('Transferencia inválida')
    return files.cancel(id)
  })

  handle(IPC.filesShowInFolder, (_event, path) => {
    if (typeof path !== 'string' || !files.isInside(path)) throw new Error('Ruta no permitida')
    shell.showItemInFolder(path)
  })

  handle(IPC.filesGetDownloadDir, () => files.directory)
}
