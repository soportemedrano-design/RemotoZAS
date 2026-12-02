import {
  app,
  clipboard,
  ipcMain,
  type BrowserWindow,
  type IpcMainEvent,
  type IpcMainInvokeEvent
} from 'electron'
import { parseRemoteInputEvent } from '@shared/input'
import { IPC, type AppInfo, type HostSessionState, type Identity } from '@shared/ipc'
import { formatPeerId, isValidPeerId } from '@shared/signaling'
import { isValidSignalingUrl, type ConfigStore } from './config-store'
import { log } from './logger'
import type { RemoteControlService } from './remote-control'
import type { ScreenCaptureService } from './screen-capture'
import { requestAttention } from './window'

export interface IpcDependencies {
  getWindow(): BrowserWindow | null
  config: ConfigStore
  capture: ScreenCaptureService
  remote: RemoteControlService
  profile: string | null
  /** URL de señalización efectiva (variable de entorno > configuración > por defecto). */
  resolveSignalingUrl(): string
}

const MAX_CLIPBOARD = 100_000

function parseHostSession(value: unknown): HostSessionState | null | undefined {
  if (value === null) return null
  if (typeof value !== 'object' || Array.isArray(value)) return undefined
  const v = value as Record<string, unknown>
  if (typeof v.sessionId !== 'string' || v.sessionId.length === 0 || v.sessionId.length > 64) return undefined
  if (typeof v.peerId !== 'string' || !isValidPeerId(v.peerId)) return undefined
  if (typeof v.allowControl !== 'boolean') return undefined
  return { sessionId: v.sessionId, peerId: v.peerId, allowControl: v.allowControl }
}

export function registerIpcHandlers(deps: IpcDependencies): void {
  const { config, capture, remote } = deps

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

  handle(IPC.appGetInfo, (): AppInfo => ({
    name: 'RemotoZAS',
    version: app.getVersion(),
    platform: process.platform,
    electron: process.versions.electron,
    profile: deps.profile,
    deviceName: config.get().deviceName
  }))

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

  handle(IPC.screenListSources, () => capture.listSources())

  handle(IPC.screenSelectSource, (_event, id) => {
    if (typeof id !== 'string' || id.length === 0 || id.length > 256) throw new Error('ID de pantalla inválido')
    return capture.selectSource(id)
  })

  handle(IPC.screenGetSelectedSource, () => capture.getSelectedSource())

  handle(IPC.hostSetSession, (_event, value) => {
    const state = parseHostSession(value)
    if (state === undefined) throw new Error('Estado de sesión inválido')
    remote.setSession(state)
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

  handle(IPC.clipboardWriteText, (_event, text) => {
    if (typeof text !== 'string' || text.length > MAX_CLIPBOARD) throw new Error('Texto inválido')
    clipboard.writeText(text)
  })
}
