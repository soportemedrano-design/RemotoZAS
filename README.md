# RemotoZAS

Aplicación de escritorio de acceso remoto estilo AnyDesk: cada equipo tiene un **ID de 9 dígitos**. Para conectarte a otro equipo introduces su ID y el otro equipo **acepta o rechaza** la solicitud. La pantalla se transmite **P2P por WebRTC**, y el ratón y el teclado viajan por un `RTCDataChannel`.

| Capa | Tecnología |
|---|---|
| Escritorio | Electron 37 + `electron-vite` |
| Interfaz | React 18 + TypeScript + Tailwind CSS 3 + Lucide React |
| Vídeo y datos | WebRTC nativo (`RTCPeerConnection`, `RTCDataChannel`) |
| Señalización | Node.js + `ws` (carpeta `server/`, paquete independiente) |
| Control nativo | `@nut-tree-fork/nut-js` → `robotjs` → solo visualización (capa de abstracción) |

---

## Requisitos

- **Node.js 20 o superior** (probado con Node 26) y npm.
- Windows 10/11, macOS o Linux con escritorio gráfico.
- macOS necesita los permisos de *Grabación de pantalla* y *Accesibilidad* para la app.

## Instalación

```bash
cd C:\tool\RemotoZAS
npm install
```

`npm install` instala también las dependencias del servidor (`server/`) mediante `postinstall`.

> Si la descarga de Electron falla o la carpeta `node_modules/electron/dist` queda vacía, consulta [Solución de problemas](#solución-de-problemas).

---

## Prueba local: servidor y dos instancias en el mismo PC

Cada instancia usa un **perfil** distinto (variable `REMOTOZAS_PROFILE`). Cada perfil tiene su propia carpeta de datos y, por tanto, **su propio ID**, que se mantiene entre arranques.

### Opción A: todo con un solo comando (modo desarrollo, con recarga en caliente)

```bash
npm run dev:all
```

Arranca, con salida coloreada por proceso:

- `[server]`: servidor de señalización en `ws://localhost:8080` (se reinicia solo al editar).
- `[A]`: instancia con perfil `a` (Vite en `http://localhost:5173`).
- `[B]`: instancia con perfil `b` (Vite en `http://localhost:5174`).

`Ctrl + C` cierra los tres procesos.

### Opción B: todo con un solo comando (versión compilada)

```bash
npm run start:all
```

Comprueba los tipos, compila y lanza el servidor y las instancias `a` y `b`. No importa el orden de arranque: las apps reconectan solas con el servidor.

### Opción C: tres terminales (para ver cada log por separado)

```bash
# Terminal 1: servidor de señalización
npm run server:dev

# Terminal 2: instancia A
npm run dev:a

# Terminal 3: instancia B
npm run dev:b
```

### Probar una sesión

1. Las dos ventanas deben mostrar **"Listo para conectar"** con el indicador en verde.
2. Copia el ID de la ventana **B** (botón junto al número).
3. En la ventana **A**, pégalo en *Puesto de trabajo remoto* y pulsa **Conectar**.
4. En **B** aparece el aviso *Solicitud de conexión entrante*. Marca o desmarca *Permitir control de ratón y teclado* y pulsa **Aceptar**.
5. **A** muestra el escritorio de B a pantalla completa, con la barra superior flotante: *Control activo / Solo ver*, *Pantalla completa* y *Desconectar*.
6. **B** muestra el panel *Sesión entrante activa*. Desde ahí puede quitar el control o finalizar la sesión.

> ⚠️ **Al probar en un solo PC con el control activado**, la ventana A controla el ratón y el teclado reales del mismo equipo que estás usando. Para probar solo el vídeo, arranca con el control desactivado:
>
> ```bash
> # PowerShell
> $env:REMOTOZAS_INPUT_BACKEND="none"; npm run dev:all
> # bash
> REMOTOZAS_INPUT_BACKEND=none npm run dev:all
> ```
>
> En cualquier momento, el equipo que comparte puede pulsar **Ctrl + Alt + Mayús + X** para retirar el control al instante. Con dos instancias en el mismo PC, este atajo solo lo registra la primera que arranca.

---

## Uso entre dos equipos de la red

1. En el equipo que hará de servidor (puede ser uno de los dos):

   ```bash
   npm run server:start
   ```

   El servidor escucha en `0.0.0.0:8080`. Abre el puerto 8080/TCP en el firewall de Windows si hace falta.

2. En **cada** equipo, apunta la app al servidor, de una de estas dos formas:
   - **Ajustes → Servidor de señalización** → `ws://IP_DEL_SERVIDOR:8080` → *Guardar*. El valor queda guardado.
   - Variable de entorno: `REMOTOZAS_SIGNALING_URL=ws://IP_DEL_SERVIDOR:8080`. Tiene prioridad sobre el valor guardado.

3. Arranca la app con `npm run dev`, o con `npm run build` seguido de `npx electron .`.

Para conectar equipos **a través de Internet** se usan los servidores STUN públicos que ya vienen configurados en `src/renderer/src/lib/rtc-config.ts`. Detrás de NAT simétricos o redes corporativas hará falta añadir un servidor **TURN** en esa misma lista.

---

## Scripts

| Comando | Qué hace |
|---|---|
| `npm run dev:all` | Servidor y las instancias A y B en modo desarrollo |
| `npm run start:all` | Compila y lanza el servidor y las instancias A y B |
| `npm run dev` / `dev:a` / `dev:b` | Una instancia en desarrollo (sin perfil / perfil `a` / perfil `b`) |
| `npm run start:a` / `start:b` | Una instancia compilada (requiere `npm run build` antes) |
| `npm run build` | Comprueba los tipos y compila main, preload y renderer en `out/` |
| `npm run typecheck` | `tsc` estricto de main/preload y renderer |
| `npm run server:dev` | Servidor de señalización con recarga automática |
| `npm run server:start` | Servidor de señalización |
| `npm run server:test` | Tests del servidor (21 tests con `node:test`) |
| `npm run test:e2e` | Compila y ejecuta la prueba de extremo a extremo con dos instancias reales (ver [Tests](#tests)) |
| `npm test` | Tests del servidor y prueba E2E |

## Variables de entorno

| Variable | Dónde | Descripción |
|---|---|---|
| `REMOTOZAS_PROFILE` | app | Perfil local: carpeta de datos `%APPDATA%\RemotoZAS-<perfil>` y un ID propio |
| `REMOTOZAS_SIGNALING_URL` | app | URL `ws://` o `wss://` del servidor (por defecto `ws://localhost:8080`) |
| `REMOTOZAS_INPUT_BACKEND` | app | `nut-js`, `robotjs` o `none` (fuerza el motor de control) |
| `REMOTOZAS_CAPTURER` | app (Windows) | `wgc` reactiva Windows Graphics Capture (ver más abajo) |
| `PORT` / `HOST` | servidor | Puerto (8080) e interfaz (`0.0.0.0`) de escucha |
| `REQUEST_TIMEOUT_MS` | servidor | Caducidad de una solicitud sin respuesta (30000) |

El servidor expone `GET /health` con estadísticas (clientes, registros, sesiones).

---

## Tests

### Servidor de señalización

```bash
npm run server:test
```

Son 21 tests (`node:test`) del protocolo y del servidor: registro, IDs duplicados, solicitud, aceptación y rechazo, caducidad, cancelación, retransmisión de SDP/ICE, intentos de colarse en una sesión ajena, equipos ocupados y desconexiones.

### Prueba de extremo a extremo (`scripts/e2e.mjs`)

```bash
npm run test:e2e            # compila y ejecuta
node scripts/e2e.mjs        # usa la compilación existente en out/
node scripts/e2e.mjs --verbose   # muestra en vivo los logs de todos los procesos
```

El script levanta un servidor de señalización en un puerto libre y dos instancias reales de Electron (A = visor, B = host) con perfiles temporales. Después las maneja mediante el Chrome DevTools Protocol y comprueba:

1. que ambas instancias se registran con IDs distintos de 9 dígitos;
2. que A solicita la conexión y en B aparece el aviso de aceptación;
3. que, al aceptar, A recibe el escritorio de B por WebRTC (vídeo con resolución real);
4. que B muestra la sesión activa y ambos lados indican "solo visualización";
5. que, al desconectar desde A, ambos vuelven al inicio y el servidor no conserva sesiones abiertas;
6. que un rechazo de B se notifica a A.

| Aspecto | Comportamiento |
|---|---|
| Control de entrada | Se desactiva (`REMOTOZAS_INPUT_BACKEND=none`): la prueba **no mueve el ratón ni pulsa teclas** |
| Limpieza | Al terminar, pase o falle, cierra todos los procesos y borra los perfiles temporales (`%APPDATA%\RemotoZAS-e2e…`) |
| Si falla | Termina con código 1 y muestra el paso que falló, la consola de cada ventana y los logs del servidor y de las dos instancias |
| Requisitos | Node ≥ 22, dependencias instaladas y un **escritorio gráfico** (captura la pantalla real; no funciona en un CI sin pantalla) |

No cubre el control real de ratón y teclado. Esa parte hay que probarla a mano entre dos equipos.

---

## Arquitectura

```
RemotoZAS/
├── server/                      Servidor de señalización (paquete independiente)
│   ├── index.ts                 Arranque, PORT/HOST, cierre limpio
│   ├── src/protocol.ts          Tipos y validación de mensajes
│   ├── src/signaling-server.ts  Registro de IDs, solicitudes, retransmisión de SDP/ICE, heartbeat, /health
│   └── test/signaling.test.ts
├── src/
│   ├── shared/                  Contratos comunes: señalización, IPC y eventos de entrada
│   ├── main/                    Proceso principal de Electron
│   │   ├── index.ts             Perfiles, permisos, atajo de emergencia, arranque
│   │   ├── config-store.ts      ID de 9 dígitos persistente (config.json)
│   │   ├── screen-capture.ts    desktopCapturer + setDisplayMediaRequestHandler
│   │   ├── remote-control.ts    Ejecuta los eventos recibidos (cola, coordenadas, soltar teclas)
│   │   ├── input/               Motores nut-js / robotjs / ninguno
│   │   ├── ipc.ts               Manejadores IPC validados
│   │   └── window.ts
│   ├── preload/                 contextBridge: expone window.remotozas
│   └── renderer/src/            React
│       ├── hooks/useWebRTC.ts   Máquina de estados de la sesión (visor y host)
│       ├── hooks/useSignaling.ts
│       ├── lib/                 Cliente WebSocket, captura de entrada, config. RTC
│       └── components/          Paneles, aviso de solicitud entrante, vista de sesión, ajustes
└── electron.vite.config.ts
```

### Flujo de una sesión

```
A (visor)               Servidor                     B (host)
  │ register ─────────────▶│◀───────────────── register │
  │ connect-request(B) ───▶│── incoming-request ───────▶│  aviso Aceptar/Rechazar
  │                        │◀─ connect-response(✓) ─────│  host.setSession() → getDisplayMedia()
  │◀── request-accepted ───│── session-started ────────▶│
  │◀──────────── offer (SDP) ◀─────────────────────────│  el host crea la oferta (pista de vídeo)
  │── answer (SDP) ─────────────────────────────────────▶│
  │◀──────────────────── ICE ⇄ ICE ─────────────────────▶│
  │═══════ vídeo P2P (WebRTC) ═══════════════════════════│
  │═══════ DataChannel "input": ratón/teclado ══════════▶│  → IPC → main → nut-js
  │◀══════ control-state (permitido/disponible) ═════════│
```

- **Coordenadas**: el visor envía posiciones relativas (0..1) dentro de la imagen, sin contar las bandas negras. El host las convierte a píxeles reales del monitor capturado, teniendo en cuenta el escalado de pantalla.
- **Teclas**: se envía `KeyboardEvent.code` (la tecla física), así que el carácter final lo decide la distribución de teclado del host.

### Seguridad

- Ninguna conexión empieza sin que el usuario del host la **acepte** expresamente. Las solicitudes caducan a los 30 s.
- El proceso main **solo entrega la pantalla** mientras haya una sesión aceptada, y **solo inyecta entrada** si el host permite el control.
- El servidor valida cada mensaje, limita su tamaño y solo retransmite SDP/ICE entre los dos participantes de una sesión aceptada.
- Renderer aislado (`sandbox`, `contextIsolation`, sin `nodeIntegration`, CSP estricta). El preload expone solo funciones concretas y el main valida el origen y los datos de cada mensaje IPC.
- Al terminar una sesión o retirar el control se sueltan todas las teclas y botones que hubieran quedado pulsados. El atajo **Ctrl + Alt + Mayús + X** retira el control al instante.
- El vídeo y los datos van cifrados de extremo a extremo (DTLS-SRTP / SCTP-DTLS). Para producción, usa `wss://` en la señalización.

---

## Solución de problemas

**"Could not start video source" al aceptar una sesión (Windows).**
Windows Graphics Capture (WGC), el capturador por defecto de Chromium, falla en algunos adaptadores gráficos, por ejemplo el **VMware SVGA 3D** de las máquinas virtuales. RemotoZAS lo desactiva por defecto en Windows, de modo que Chromium usa DXGI con respaldo GDI. Si en tu equipo prefieres WGC, arranca con `REMOTOZAS_CAPTURER=wgc`.

**La descarga de Electron falla (`ETIMEDOUT`) o `node_modules/electron/dist` queda vacío.**
Reintenta con `node node_modules\electron\install.js`. Con Node 26, el instalador de Electron puede terminar sin extraer el zip. En ese caso, extráelo a mano desde la caché de `@electron/get`:

```powershell
$zip = Get-ChildItem "$env:LOCALAPPDATA\electron\Cache" -Recurse -Filter "electron-v*-win32-x64.zip" | Select-Object -First 1
Remove-Item -Recurse -Force node_modules\electron\dist -ErrorAction SilentlyContinue
Expand-Archive $zip.FullName node_modules\electron\dist
Move-Item -Force node_modules\electron\dist\electron.d.ts node_modules\electron\
Set-Content -NoNewline node_modules\electron\path.txt electron.exe
```

**La app dice "Sin conexión con el servidor".**
Comprueba que el servidor está arrancado (`http://localhost:8080/health`) y que la URL de *Ajustes* es correcta. La app reintenta sola cada pocos segundos.

**"Este ID ya está conectado desde otro equipo".**
Dos instancias usan el mismo perfil. Arráncalas con valores distintos de `REMOTOZAS_PROFILE`.

**El control remoto aparece como "no disponible".**
El binario nativo de `@nut-tree-fork/nut-js` no se pudo cargar. En *Ajustes → Control remoto de este equipo* se muestra el motivo. La sesión sigue funcionando en modo solo visualización. Como alternativa puedes instalar `robotjs` (`npm install robotjs`), que se detecta automáticamente.

**macOS: pantalla negra o el ratón no se mueve.**
Concede a la app (o a la Terminal, en desarrollo) los permisos de *Grabación de pantalla* y *Accesibilidad* en Ajustes del Sistema → Privacidad y seguridad.
