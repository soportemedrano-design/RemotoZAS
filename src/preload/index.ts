import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { RemoteInputEvent } from '@shared/input'
import { IPC, type RemotozasApi, type Unsubscribe } from '@shared/ipc'

/** Suscripción a un evento main → renderer que no expone el objeto `event` de Electron. */
function subscribe<Args extends unknown[]>(channel: string, callback: (...args: Args) => void): Unsubscribe {
  const listener = (_event: IpcRendererEvent, ...args: unknown[]): void => callback(...(args as Args))
  ipcRenderer.on(channel, listener)
  return () => {
    ipcRenderer.removeListener(channel, listener)
  }
}

const api: RemotozasApi = {
  app: {
    getInfo: () => ipcRenderer.invoke(IPC.appGetInfo)
  },
  identity: {
    get: () => ipcRenderer.invoke(IPC.identityGet)
  },
  settings: {
    getSignalingUrl: () => ipcRenderer.invoke(IPC.settingsGetSignalingUrl),
    setSignalingUrl: (url: string) => ipcRenderer.invoke(IPC.settingsSetSignalingUrl, url)
  },
  screen: {
    listSources: () => ipcRenderer.invoke(IPC.screenListSources),
    selectSource: (id: string) => ipcRenderer.invoke(IPC.screenSelectSource, id),
    getSelectedSource: () => ipcRenderer.invoke(IPC.screenGetSelectedSource)
  },
  host: {
    setSession: (state) => ipcRenderer.invoke(IPC.hostSetSession, state),
    setControlAllowed: (allowed: boolean) => ipcRenderer.invoke(IPC.hostSetControlAllowed, allowed),
    onControlRevoked: (callback: () => void) => subscribe<[]>(IPC.hostControlRevoked, callback)
  },
  input: {
    getCapabilities: () => ipcRenderer.invoke(IPC.inputGetCapabilities),
    send: (event: RemoteInputEvent) => ipcRenderer.send(IPC.inputEvent, event)
  },
  window: {
    setFullscreen: (fullscreen: boolean) => ipcRenderer.invoke(IPC.windowSetFullscreen, fullscreen),
    toggleFullscreen: () => ipcRenderer.invoke(IPC.windowToggleFullscreen),
    onFullscreenChange: (callback: (fullscreen: boolean) => void) =>
      subscribe<[boolean]>(IPC.windowFullscreenChanged, (fullscreen) => callback(fullscreen === true)),
    requestAttention: () => ipcRenderer.send(IPC.windowRequestAttention)
  },
  clipboard: {
    writeText: (text: string) => ipcRenderer.invoke(IPC.clipboardWriteText, text)
  }
}

contextBridge.exposeInMainWorld('remotozas', api)
