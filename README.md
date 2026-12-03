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
4. En **B** aparece el aviso *Solicitud de conexión entrante*. Marca o desmarca *Permitir control, portapapeles y envío de archivos* y pulsa **Aceptar**.
5. **A** muestra el escritorio de B a pantalla completa, con la barra superior flotante (ver la tabla siguiente).
6. **B** muestra el panel *Sesión entrante activa*. Desde ahí puede quitar el control, enviar archivos o finalizar la sesión.

| Barra de la sesión (visor) | Qué hace |
|---|---|
| Estadísticas | fps, tasa de bits, latencia y tipo de conexión (LAN, directa o vía TURN) |
| *Control activo / Solo ver* | Activa o pausa el envío de ratón y teclado |
| **Pantalla** | Cambia el monitor remoto que se transmite, en plena sesión y sin reconectar |
| **Calidad** | *Equilibrado* (30 fps), *Mejor calidad* (texto nítido), *Más fluido* (60 fps, resolución reducida), *Ahorro de datos* (15 fps, media resolución, 1 Mbps) |
| **Teclas** | Ctrl + Mayús + Esc, Alt + Tab, Alt + F4, Win, Win + D/E/R, Impr Pant. *Ctrl + Alt + Supr* aparece desactivado (ver más abajo) |
| Portapapeles | Texto copiado en un equipo disponible en el otro (en ambos sentidos) |
| Clip / arrastrar | Envía archivos al equipo remoto; también se pueden **arrastrar sobre el vídeo** |

### Acceso desatendido (con contraseña)

1. En el equipo que se va a controlar: **Ajustes → Acceso desatendido**. Activa la casilla, escribe una contraseña (mínimo 8 caracteres) dos veces y pulsa **Guardar**. La casilla *Permitir control, portapapeles y archivos* decide qué puede hacer quien entre.
2. En el otro equipo: escribe el ID, pulsa *Acceso desatendido (con contraseña)*, escribe la contraseña y pulsa **Conectar**. La sesión empieza sin que nadie tenga que aceptar.

- La contraseña se guarda como hash **scrypt** con sal en `config.json`; nunca se guarda ni se transmite en claro fuera del canal cifrado de la sesión.
- Se admite **un intento por conexión**. Tras **5 fallos en 10 minutos**, el acceso desatendido se bloquea 10 minutos.
- Si el equipo remoto no tiene el acceso desatendido activado, se le muestra el aviso normal de aceptación.
- Funciona mientras **RemotoZAS esté abierto y haya una sesión de Windows iniciada** (sin la pantalla de inicio de sesión ni la de bloqueo, que necesitan un servicio de Windows; ver *Limitaciones*).

### Archivos y portapapeles

- Los archivos recibidos se guardan en `Descargas\RemotoZAS` (configurable con `REMOTOZAS_DOWNLOAD_DIR`). Nunca se sobrescribe: si el nombre existe se añade ` (1)`, ` (2)`… El panel *Transferencias* muestra el progreso y permite cancelar o abrir la carpeta.
- Límite de 4 GiB por archivo; los envíos de cada lado van de uno en uno por un DataChannel propio, con control de flujo.
- El host **solo acepta archivos y portapapeles** del visor si tiene permitido el control. El visor siempre puede recibir archivos del host.
- El portapapeles compartido es solo de **texto** (hasta 1 MB) y se activa o desactiva desde la barra.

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

## Instalador para Windows

```bash
npm run dist        # instalador + versión portable en dist/
npm run dist:dir    # solo la carpeta dist/win-unpacked (prueba rápida, sin instalador)
```

| Archivo | Qué es |
|---|---|
| `dist/RemotoZAS-Setup-<versión>.exe` | Instalador NSIS en español. Por defecto instala solo para el usuario actual (sin permisos de administrador) en `%LOCALAPPDATA%\Programs\RemotoZAS`; permite elegir instalar para todos los usuarios o cambiar la carpeta. Crea accesos directos en el escritorio y el menú Inicio |
| `dist/RemotoZAS-Portable-<versión>.exe` | Un solo ejecutable que no se instala (arranca algo más lento porque se descomprime en cada uso) |

- **Servidor por defecto del instalador**: la app instalada usa `ws://localhost:8080` salvo que se compile con la URL de tu servidor, que quedará como valor por defecto en todos los equipos:

  ```powershell
  $env:REMOTOZAS_BUILD_SIGNALING_URL="wss://señal.tudominio.com"; npm run dist
  ```

  Cada usuario puede cambiarla luego en *Ajustes*; la variable `REMOTOZAS_SIGNALING_URL` sigue teniendo prioridad.
- **Bandeja del sistema y segundo plano**: al cerrar la ventana, RemotoZAS sigue disponible en la bandeja (con el ID en el menú). Se sale del todo con *Salir* en el icono de la bandeja. Si empieza una sesión con la ventana oculta, la ventana aparece para que quien esté delante lo vea.
- **Iniciar con Windows**: en *Ajustes → Inicio y segundo plano* (solo en la app instalada). Arranca oculta en la bandeja. Junto con el acceso desatendido permite conectarse a un equipo sin nadie delante, siempre que haya una sesión de Windows iniciada.
- **Desinstalación**: quita la app, los accesos directos y el inicio automático, pero **conserva** `%APPDATA%\RemotoZAS\config.json` (ID del puesto y contraseña desatendida), de modo que al reinstalar el equipo mantiene su ID.
- **Icono**: `npm run icons` regenera `build/icon.ico`, `build/icon.png` y `resources/icon.png` desde `scripts/make-icon.mjs`.
- **Sin firma de código**: Windows SmartScreen mostrará «Windows protegió su PC» la primera vez (*Más información → Ejecutar de todas formas*). Para evitarlo hace falta un certificado de firma de código.
- **Módulo nativo**: el motor de control (`libnut`) se extrae fuera del `app.asar` (`asarUnpack`), porque Windows no puede cargar un `.node` desde dentro del archivo.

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
| `REMOTOZAS_BUILD_SIGNALING_URL` | compilación | URL de señalización por defecto grabada en el instalador (`npm run dist`) |
| `REMOTOZAS_DOWNLOAD_DIR` | app | Carpeta donde se guardan los archivos recibidos (por defecto `Descargas\RemotoZAS`) |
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
5. que A muestra estadísticas (fps, Mbps, latencia);
6. que el cambio de monitor vuelve a capturar la pantalla sin renegociar;
7. que los perfiles de calidad se aplican en vivo (1920 px → 960 px con *Ahorro de datos* → 1920 px);
8. que un archivo enviado de B a A llega idéntico byte a byte;
9. que, al desconectar desde A, ambos vuelven al inicio y el servidor no conserva sesiones abiertas;
10. que un rechazo de B se notifica a A;
11. que, con acceso desatendido, una contraseña incorrecta se rechaza y la correcta abre la sesión sin aviso en B.

| Aspecto | Comportamiento |
|---|---|
| Control de entrada | Se desactiva (`REMOTOZAS_INPUT_BACKEND=none`): la prueba **no mueve el ratón ni pulsa teclas** |
| Limpieza | Al terminar, pase o falle, cierra todos los procesos y borra los perfiles temporales (`%APPDATA%\RemotoZAS-e2e…`) |
| Si falla | Termina con código 1 y muestra el paso que falló, la consola de cada ventana y los logs del servidor y de las dos instancias |
| Requisitos | Node ≥ 22, dependencias instaladas y un **escritorio gráfico** (captura la pantalla real; no funciona en un CI sin pantalla) |

No cubre el control real de ratón y teclado, las teclas especiales, el portapapeles (en un mismo PC ambos lados comparten portapapeles) ni el envío de archivos de A a B (requiere control permitido). Esas partes hay que probarlas a mano entre dos equipos.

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
│   ├── shared/                  Contratos comunes: señalización, IPC, entrada, canal de control y archivos
│   ├── main/                    Proceso principal de Electron
│   │   ├── index.ts             Perfiles, permisos, atajo de emergencia, arranque
│   │   ├── config-store.ts      ID de 9 dígitos y ajustes persistentes (config.json)
│   │   ├── unattended.ts        Acceso desatendido: hash scrypt, verificación y bloqueo por fallos
│   │   ├── clipboard-watch.ts   Vigila el portapapeles local durante la sesión (sin eco)
│   │   ├── file-receiver.ts     Guarda los archivos recibidos (nombres seguros, sin sobrescribir)
│   │   ├── screen-capture.ts    desktopCapturer + setDisplayMediaRequestHandler
│   │   ├── remote-control.ts    Ejecuta los eventos recibidos (cola, coordenadas, soltar teclas)
│   │   ├── input/               Motores nut-js / robotjs / ninguno
│   │   ├── ipc.ts               Manejadores IPC validados
│   │   └── window.ts
│   ├── preload/                 contextBridge: expone window.remotozas
│   └── renderer/src/            React
│       ├── hooks/useWebRTC.ts   Máquina de estados de la sesión (visor y host)
│       ├── hooks/useSignaling.ts
│       ├── lib/                 Cliente WebSocket, captura de entrada, config. RTC, transferencias, estadísticas
│       └── components/          Paneles, aviso de solicitud entrante, vista de sesión, ajustes
└── electron.vite.config.ts
```

### Flujo de una sesión

```
A (visor)               Servidor                     B (host)
  │ register ─────────────▶│◀───────────────── register │
  │ connect-request(B) ───▶│── incoming-request ───────▶│  aviso Aceptar/Rechazar
  │   (mode: attended |    │                            │  (desatendido: acepta sin aviso)
  │    unattended)         │◀─ connect-response(✓) ─────│
  │◀── request-accepted ───│── session-started ────────▶│
  │◀──────────── offer (SDP) ◀─────────────────────────│  transceptor de vídeo aún sin pista
  │── answer (SDP) ─────────────────────────────────────▶│
  │◀──────────────────── ICE ⇄ ICE ─────────────────────▶│
  │══ "input": auth {contraseña} (solo desatendido) ════▶│  main verifica (scrypt) → auth-result
  │                                                      │  host.setSession() → getDisplayMedia() → replaceTrack
  │═══════ vídeo P2P (WebRTC) ═══════════════════════════│
  │═══════ "input": ratón/teclado/combos, select-screen, quality, clipboard ═▶│
  │◀══════ control-state, screens, quality-applied, clipboard ═══════════════│
  │◀══════ "files": file-start / trozos binarios / file-end ⇄ file-saved ═══▶│
```

- **Monitor y calidad sin renegociar**: el host crea la oferta con un transceptor de vídeo vacío y pone la pantalla con `replaceTrack`. Cambiar de monitor es volver a capturar y sustituir la pista; la calidad se aplica con `RTCRtpSender.setParameters` (tasa de bits, fps, escala) y `contentHint`.

- **Coordenadas**: el visor envía posiciones relativas (0..1) dentro de la imagen, sin contar las bandas negras. El host las convierte a píxeles reales del monitor capturado, teniendo en cuenta el escalado de pantalla.
- **Teclas**: se envía `KeyboardEvent.code` (la tecla física), así que el carácter final lo decide la distribución de teclado del host.

### Seguridad

- Ninguna conexión empieza sin que el usuario del host la **acepte** expresamente o sin la **contraseña de acceso desatendido**, si el host la ha activado. Las solicitudes caducan a los 30 s y la contraseña debe llegar en 20 s.
- En una sesión desatendida el host no captura la pantalla ni acepta entrada, archivos o portapapeles hasta validar la contraseña.
- El proceso main **solo entrega la pantalla** mientras haya una sesión aceptada, y **solo inyecta entrada** si el host permite el control.
- El servidor valida cada mensaje, limita su tamaño y solo retransmite SDP/ICE entre los dos participantes de una sesión aceptada.
- Renderer aislado (`sandbox`, `contextIsolation`, sin `nodeIntegration`, CSP estricta). El preload expone solo funciones concretas y el main valida el origen y los datos de cada mensaje IPC.
- Al terminar una sesión o retirar el control se sueltan todas las teclas y botones que hubieran quedado pulsados. El atajo **Ctrl + Alt + Mayús + X** retira el control al instante.
- El vídeo y los datos van cifrados de extremo a extremo (DTLS-SRTP / SCTP-DTLS). Para producción, usa `wss://` en la señalización.

---

## Limitaciones conocidas (sin servicio de Windows)

- **Ctrl + Alt + Supr** no se puede simular desde una aplicación normal: Windows solo lo acepta de un servicio con privilegios de sistema (`SendSAS`). Por eso aparece desactivado en el menú *Teclas*, con el aviso correspondiente.
- Por el mismo motivo, RemotoZAS **no ve la pantalla de inicio de sesión, la de bloqueo ni los avisos de UAC** (escritorio seguro), y el acceso desatendido solo funciona con una sesión de usuario iniciada y la app abierta.
- Ambas cosas se resolverán con el servicio de Windows previsto junto al instalador.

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
