import { join } from 'node:path'
import { app, Menu, nativeImage, Tray, type NativeImage } from 'electron'
import type { StartupSettings } from '@shared/ipc'
import { formatPeerId } from '@shared/signaling'
import type { ConfigStore } from './config-store'
import { log } from './logger'

/** Argumento con el que el sistema abre RemotoZAS al iniciar sesión (sin mostrar la ventana). */
export const HIDDEN_ARG = '--hidden'
/** Nombre de la entrada de inicio automático (el desinstalador la borra con este nombre). */
const LOGIN_ITEM_NAME = 'RemotoZAS'

export function appIcon(): NativeImage {
  return nativeImage.createFromPath(join(app.getAppPath(), 'resources', 'icon.png'))
}

export function startedHidden(): boolean {
  return process.argv.includes(HIDDEN_ARG)
}

/** El inicio automático solo tiene sentido en la app instalada (en desarrollo apuntaría a electron.exe). */
function loginItemsAvailable(): boolean {
  return app.isPackaged && (process.platform === 'win32' || process.platform === 'darwin')
}

export function getStartupSettings(config: ConfigStore): StartupSettings {
  const available = loginItemsAvailable()
  const openAtLogin = available
    ? app.getLoginItemSettings({ args: [HIDDEN_ARG], name: LOGIN_ITEM_NAME } as Electron.LoginItemSettingsOptions)
        .openAtLogin
    : false
  return { openAtLogin, closeToTray: config.get().closeToTray, openAtLoginAvailable: available }
}

export async function setStartupSettings(
  config: ConfigStore,
  settings: { openAtLogin: boolean; closeToTray: boolean }
): Promise<StartupSettings> {
  if (loginItemsAvailable()) {
    app.setLoginItemSettings({
      openAtLogin: settings.openAtLogin,
      args: [HIDDEN_ARG],
      name: LOGIN_ITEM_NAME
    } as Electron.Settings)
    log.info(`Inicio automático ${settings.openAtLogin ? 'activado' : 'desactivado'}`)
  }
  await config.update({ closeToTray: settings.closeToTray })
  return getStartupSettings(config)
}

/** Icono en la bandeja del sistema con el ID del puesto y las acciones básicas. */
export function createTray(options: { peerId: string; title: string; onOpen: () => void; onQuit: () => void }): Tray {
  const icon = appIcon().resize({ width: 16, height: 16, quality: 'best' })
  const tray = new Tray(icon)
  tray.setToolTip(`${options.title} — ID ${formatPeerId(options.peerId)}`)
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: `ID: ${formatPeerId(options.peerId)}`, enabled: false },
      { type: 'separator' },
      { label: 'Abrir RemotoZAS', click: options.onOpen },
      { label: 'Salir', click: options.onQuit }
    ])
  )
  tray.on('click', options.onOpen)
  tray.on('double-click', options.onOpen)
  return tray
}
