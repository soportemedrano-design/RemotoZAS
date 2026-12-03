# RemotoZAS — Historial y avance

Documento para retomar el proyecto en futuras sesiones. Recoge qué se ha hecho, cómo se ha probado, las decisiones tomadas y lo que queda pendiente.

- **Repositorio**: https://github.com/soportemedrano-design/RemotoZAS (privado), rama `main`
- **Carpeta local**: `C:\tool\RemotoZAS`
- **Especificación original**: `prompt.txt` (en la spec se llamaba `/deskflow`; se guardó en esta carpeta)
- **Última actualización**: 2026-12-03

---

## 1. Qué es

Aplicación de escritorio remoto P2P tipo AnyDesk:

- **App**: Electron 37 + electron-vite 3 + React 18 + TypeScript + Tailwind 3 + Lucide.
- **Vídeo y datos**: WebRTC nativo (sin servidor de medios).
- **Señalización**: Node + `ws` en `server/`, un paquete independiente.
- **Control de entrada**: `@nut-tree-fork/nut-js`, con robotjs como alternativa, detrás de una capa de abstracción en `src/main/input/`.

---

## 2. Cronología

| Fecha | Commit | Avance |
|---|---|---|
| 2026-12-02 | `b5e3740` | MVP completo en los 5 pasos de la spec: servidor de señalización, ID persistente de 9 dígitos, UI estilo AnyDesk, aviso para aceptar o rechazar, captura con `desktopCapturer`, vídeo WebRTC, ratón y teclado por DataChannel, atajo de emergencia |
| 2026-12-02 | `67c5802` | Prueba E2E (`scripts/e2e.mjs`): servidor y dos instancias reales de Electron manejadas por CDP |
| 2026-12-02 | `173f043` | Rueda del ratón en Windows ×120 (WHEEL_DELTA). Control real con nut-js probado: cursor ±1 px, clic, teclado, rueda y atajo de emergencia; también al 125 % de escalado |
| 2026-12-02 | `96f5b69` | Acceso desatendido con contraseña; portapapeles de texto compartido; transferencia de archivos; cambio de monitor en sesión; menú de teclas especiales (Ctrl+Alt+Supr visible pero desactivado); perfiles de calidad y estadísticas. E2E ampliado a 14 pasos |
| 2026-12-03 | `51fa0a0` | Instalador de Windows (NSIS en español y portable), icono propio, bandeja del sistema, seguir en segundo plano al cerrar, iniciar con Windows, URL de señalización por defecto al compilar |

---

## 3. Funcionalidades actuales

- **Identidad**
  - ID de 9 dígitos persistente en `%APPDATA%\RemotoZAS\config.json`.
  - Perfiles con `REMOTOZAS_PROFILE` para ejecutar varias instancias en un mismo PC.
- **Sesión atendida**
  - Aviso Aceptar/Rechazar con cuenta atrás de 30 s.
  - El host puede permitir o retirar el control en cualquier momento.
- **Sesión desatendida**
  - Contraseña guardada como hash scrypt con sal.
  - Un intento por conexión; tras 5 fallos en 10 minutos, bloqueo de 10 minutos.
  - El host no captura la pantalla ni acepta nada hasta validar la contraseña.
- **Vídeo**
  - El host crea la oferta con un transceptor de vídeo vacío y pone la pantalla con `replaceTrack`, de modo que el cambio de monitor no renegocia.
  - Perfiles de calidad, aplicados con `setParameters` y `contentHint`:
    - Equilibrado
    - Mejor calidad
    - Más fluido (60 fps)
    - Ahorro de datos
- **Estadísticas**: fps, Mbps, RTT y tipo de ruta (LAN, directa o TURN).
- **Control**
  - Coordenadas relativas 0..1, que el host convierte con `screen.dipToScreenPoint`.
  - Teclas por `KeyboardEvent.code` y combinaciones de teclas.
  - Al terminar o revocar se sueltan todas las teclas y botones.
  - El atajo **Ctrl+Alt+Mayús+X** revoca el control al instante.
- **Portapapeles**: solo texto, en ambos sentidos y sin eco. El host lo acepta solo si permite el control.
- **Archivos**
  - Van por el DataChannel `files` (id 1), con control de flujo por `bufferedAmount`.
  - Se guardan en `Descargas\RemotoZAS` sin sobrescribir.
  - Límite de 4 GiB por archivo.
- **App instalada**
  - Icono en la bandeja del sistema con el ID.
  - Al cerrar, la ventana se oculta en la bandeja.
  - Si empieza una sesión con la ventana oculta, la ventana aparece.
  - Opción de iniciar con Windows (`--hidden`).

---

## 4. Estructura clave

```
server/                     Señalización: protocol.ts, signaling-server.ts, 23 tests
src/shared/                 Contratos: signaling.ts (copia del protocolo), ipc.ts, input.ts, channel.ts, files.ts
src/main/                   index.ts, config-store.ts, unattended.ts, clipboard-watch.ts, file-receiver.ts,
                            screen-capture.ts, remote-control.ts, input/, ipc.ts, tray.ts, window.ts
src/preload/                contextBridge → window.remotozas
src/renderer/src/           hooks/useWebRTC.ts (máquina de estados), lib/ (file-transfer, rtc-stats…), components/
scripts/e2e.mjs             Prueba de extremo a extremo
scripts/make-icon.mjs       Genera build/icon.ico, build/icon.png, resources/icon.png
electron-builder.yml        Empaquetado; build/installer.nsh (ganchos NSIS)
```

**Regla importante**: el protocolo de señalización está duplicado en `server/src/protocol.ts` y `src/shared/signaling.ts`. Hay que mantener ambos sincronizados.

---

## 5. Comandos

| Comando | Uso |
|---|---|
| `npm install` | Instala la app y, con `postinstall`, el servidor |
| `npm run dev:all` | Servidor + instancias A y B en desarrollo |
| `npm run typecheck` | Comprobación de tipos de main/preload y del renderer |
| `npm run server:test` | 23 tests del servidor |
| `npm run test:e2e` | Compila y ejecuta el E2E de 14 pasos (necesita escritorio gráfico) |
| `npm run dist` | Instalador y portable en `dist/` |
| `npm run dist:dir` | Solo `dist/win-unpacked` (prueba rápida) |
| `npm run icons` | Regenera los iconos |

**Variables de entorno**

| Variable | Efecto |
|---|---|
| `REMOTOZAS_PROFILE` | Perfil local, con carpeta de datos e ID propios |
| `REMOTOZAS_SIGNALING_URL` | URL del servidor de señalización; tiene prioridad sobre el valor guardado |
| `REMOTOZAS_INPUT_BACKEND` | `nut-js`, `robotjs` o `none` |
| `REMOTOZAS_CAPTURER` | `wgc` reactiva Windows Graphics Capture |
| `REMOTOZAS_DOWNLOAD_DIR` | Carpeta de los archivos recibidos |
| `REMOTOZAS_BUILD_SIGNALING_URL` | Al compilar: URL de señalización por defecto del instalador |
| `PORT`, `HOST`, `REQUEST_TIMEOUT_MS` | Servidor |

---

## 6. Pruebas realizadas y resultado

- **Servidor**: 23 de 23 tests pasan.
- **E2E**: 14 de 14 pasos superados.
  - Registro, aviso de aceptación y vídeo 1920×1080.
  - Estadísticas, cambio de monitor y calidad (1920 → 960 → 1920 px).
  - Archivo de 300 KB idéntico byte a byte.
  - Colgar, rechazo, y acceso desatendido con contraseña incorrecta y correcta.
- **Control real con nut-js** (con permiso, moviendo el ratón real): correcto al 100 % y al 125 % de escalado.
- **Instalador**
  - La instalación silenciosa crea el ejecutable, el desinstalador, los accesos directos y la entrada en «Aplicaciones».
  - La app instalada carga nut-js desde `app.asar.unpacked`.
  - La desinstalación silenciosa no deja restos y conserva `config.json`.

**Sin probar todavía**

- Las teclas especiales.
- El portapapeles entre dos equipos reales.
- El envío de archivos de A a B (requiere control permitido).
- Varios monitores físicos.
- Escalados de 150 % o más.
- robotjs.
- El inicio automático con Windows: escribir la clave `Run` desde una prueba lo bloqueó el clasificador de seguridad. Hay que probarlo a mano desde Ajustes en la app instalada.

---

## 7. Entorno y problemas conocidos

- **VM VMware (SVGA 3D)**: Windows Graphics Capture falla con `NotReadableError`. El main lo desactiva en Windows, y `REMOTOZAS_CAPTURER=wgc` lo reactiva.
- **Node 26**: el `install.js` de Electron no extrae el zip. Se extrajo a mano desde la caché de `@electron/get`; el README explica cómo.
- **Dos instancias en el mismo PC**: solo la primera registra el atajo de emergencia. Con el control activo, se ven dos `mouseup` por clic; es un artefacto de que ambas ventanas estén en el mismo equipo.
- **Git y GitHub**: `gh` CLI no está instalado. El push funciona con el administrador de credenciales de Windows.
- **Instalador sin firmar**: SmartScreen avisa la primera vez.

---

## 8. Limitaciones por diseño (versión sin servicio de Windows)

- No se puede enviar un Ctrl+Alt+Supr real: requiere `SendSAS` desde un servicio SYSTEM.
- No se ve la pantalla de inicio de sesión, la de bloqueo ni los avisos de UAC (escritorio seguro).
- El acceso desatendido funciona solo con una sesión de Windows iniciada y RemotoZAS abierto o en la bandeja.

---

## 9. Pendiente (próximos avances)

1. **Servicio de Windows**: SendSAS para Ctrl+Alt+Supr, y captura y control en el escritorio seguro y la pantalla de inicio de sesión. Se instalaría con el instalador en modo «todos los usuarios».
2. **Servidor desplegado**: señalización con TLS (`wss://`) y un servidor TURN (p. ej. coturn) para redes con NAT simétrico. Falta decidir dónde alojarlo. Después, compilar con `REMOTOZAS_BUILD_SIGNALING_URL`.
3. **Protección del ID**: clave secreta por puesto en el registro y límite de solicitudes en el servidor.
4. **Firma de código** del instalador (certificado).
5. **Actualización automática** (electron-updater; el `.blockmap` ya se genera).
6. **Pruebas manuales entre dos equipos**: teclas especiales, portapapeles, archivos de A a B, varios monitores e inicio con Windows.
7. **Opcional**: regla del firewall de Windows en el instalador, audio, chat y grabación de sesión.

---

## 10. Normas de trabajo acordadas

- El usuario avanza paso a paso y pide cada paso explícitamente.
- Solo se hace commit o push cuando el usuario lo pide. Los mensajes de commit van en español y terminan con `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- No se mueve el ratón ni el teclado reales sin permiso expreso. Las pruebas automáticas usan `REMOTOZAS_INPUT_BACKEND=none`.
- Todo el código va completo, sin `// TODO`, y los comentarios y textos de la UI van en español.
