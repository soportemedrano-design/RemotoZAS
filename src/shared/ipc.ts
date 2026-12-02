/**
 * Contrato IPC entre main y renderer. El preload implementa `RemotozasApi`
 * y lo expone como `window.remotozas` mediante contextBridge.
 */
import type { RemoteInputEvent } from './input'

export const IPC = {
  appGetInfo: 'app:get-info',
  identityGet: 'identity:get',
  settingsGetSignalingUrl: 'settings:get-signaling-url',
  settingsSetSignalingUrl: 'settings:set-signaling-url',
  screenListSources: 'screen:list-sources',
  screenSelectSource: 'screen:select-source',
  screenGetSelectedSource: 'screen:get-selected-source',
  hostSetSession: 'host:set-session',
  hostSetControlAllowed: 'host:set-control-allowed',
  /** main → renderer: el usuario local revocó el control con el atajo de emergencia. */
  hostControlRevoked: 'host:control-revoked',
  inputGetCapabilities: 'input:get-capabilities',
  /** renderer → main (send, sin respuesta) para mínima latencia. */
  inputEvent: 'input:event',
  windowSetFullscreen: 'window:set-fullscreen',
  windowToggleFullscreen: 'window:toggle-fullscreen',
  /** main → renderer */
  windowFullscreenChanged: 'window:fullscreen-changed',
  windowRequestAttention: 'window:request-attention',
  clipboardWriteText: 'clipboard:write-text'
} as const

export type IpcChannel = (typeof IPC)[keyof typeof IPC]

/** Atajo global que revoca al instante el control remoto en el host. */
export const EMERGENCY_SHORTCUT = 'CommandOrControl+Alt+Shift+X'
export const EMERGENCY_SHORTCUT_LABEL = 'Ctrl + Alt + Mayús + X'

export interface AppInfo {
  name: string
  version: string
  platform: string
  electron: string
  /** Perfil local (REMOTOZAS_PROFILE) para ejecutar varias instancias en un mismo equipo. */
  profile: string | null
  deviceName: string
}

export interface Identity {
  /** 9 dígitos sin espacios, p. ej. "123456789". */
  id: string
  /** Con espacios, p. ej. "123 456 789". */
  formatted: string
}

export interface ScreenSource {
  id: string
  name: string
  displayId: string | null
  isPrimary: boolean
  /** Tamaño lógico (DIP) de la pantalla; 0 si no se pudo asociar a un monitor. */
  width: number
  height: number
  /** Miniatura como data URL PNG (puede estar vacía). */
  thumbnail: string
  selected: boolean
}

export interface HostSessionState {
  sessionId: string
  /** ID del equipo que nos está viendo. */
  peerId: string
  /** Si el visor puede mover el ratón y usar el teclado. */
  allowControl: boolean
}

export type InputBackendName = 'nut-js' | 'robotjs' | 'none'

export interface InputCapabilities {
  available: boolean
  backend: InputBackendName
  /** Motivo por el que no hay control disponible (si aplica). */
  reason?: string
}

export type Unsubscribe = () => void

export interface RemotozasApi {
  app: {
    getInfo(): Promise<AppInfo>
  }
  identity: {
    get(): Promise<Identity>
  }
  settings: {
    getSignalingUrl(): Promise<string>
    /** Guarda la URL (ws:// o wss://) y devuelve la URL efectiva. */
    setSignalingUrl(url: string): Promise<string>
  }
  screen: {
    listSources(): Promise<ScreenSource[]>
    selectSource(id: string): Promise<ScreenSource | null>
    getSelectedSource(): Promise<ScreenSource | null>
  }
  host: {
    /**
     * Debe llamarse al aceptar una sesión ANTES de `getDisplayMedia()`:
     * el main solo entrega la pantalla mientras haya una sesión aceptada.
     * `null` termina la sesión y libera teclas/botones pulsados.
     */
    setSession(state: HostSessionState | null): Promise<void>
    setControlAllowed(allowed: boolean): Promise<void>
    onControlRevoked(callback: () => void): Unsubscribe
  }
  input: {
    getCapabilities(): Promise<InputCapabilities>
    /** Reenvía al main un evento recibido por el DataChannel. */
    send(event: RemoteInputEvent): void
  }
  window: {
    setFullscreen(fullscreen: boolean): Promise<boolean>
    toggleFullscreen(): Promise<boolean>
    onFullscreenChange(callback: (fullscreen: boolean) => void): Unsubscribe
    /** Restaura/enfoca la ventana y la hace parpadear (solicitud entrante). */
    requestAttention(): void
  }
  clipboard: {
    writeText(text: string): Promise<void>
  }
}
