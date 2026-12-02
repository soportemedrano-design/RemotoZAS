import type { RemotozasApi } from '../shared/ipc'

declare global {
  interface Window {
    /** API segura expuesta por el preload (contextBridge). */
    readonly remotozas: RemotozasApi
  }
}

export {}
