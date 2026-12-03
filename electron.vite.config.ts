import { resolve } from 'node:path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'

const sharedAlias = { '@shared': resolve(__dirname, 'src/shared') }

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    resolve: { alias: sharedAlias },
    define: {
      // URL de señalización por defecto del instalador: REMOTOZAS_BUILD_SIGNALING_URL=wss://… npm run dist
      __BUILD_SIGNALING_URL__: JSON.stringify(process.env.REMOTOZAS_BUILD_SIGNALING_URL?.trim() ?? '')
    },
    build: {
      rollupOptions: {
        // Módulo nativo opcional: nunca se empaqueta, se carga en tiempo de ejecución si existe.
        external: ['@nut-tree-fork/nut-js']
      }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    resolve: { alias: sharedAlias }
  },
  renderer: {
    // Cada perfil (REMOTOZAS_PROFILE) usa su propia caché de Vite para que dos
    // instancias `electron-vite dev` simultáneas no escriban en la misma carpeta.
    cacheDir: process.env.REMOTOZAS_PROFILE
      ? resolve(__dirname, `node_modules/.vite-${process.env.REMOTOZAS_PROFILE.replace(/[^A-Za-z0-9_-]/g, '')}`)
      : undefined,
    resolve: {
      alias: {
        ...sharedAlias,
        '@renderer': resolve(__dirname, 'src/renderer/src')
      }
    },
    plugins: [react()]
  }
})
