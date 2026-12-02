#!/usr/bin/env node
/**
 * Prueba de extremo a extremo de RemotoZAS.
 *
 * Levanta un servidor de señalización y dos instancias reales de Electron
 * (A = visor, B = host) con perfiles temporales, y las maneja mediante el
 * Chrome DevTools Protocol para comprobar el flujo completo:
 *
 *   registro → solicitud → aviso de aceptación → vídeo WebRTC → estadísticas →
 *   cambio de monitor → calidad → envío de archivo → colgar → rechazo →
 *   acceso desatendido (contraseña incorrecta y correcta)
 *
 * El control de entrada se desactiva (REMOTOZAS_INPUT_BACKEND=none) para no
 * mover el ratón ni pulsar teclas del equipo donde se ejecuta.
 *
 * Requisitos: Node ≥ 22 (WebSocket global), `npm run build` previo y un
 * escritorio gráfico (la prueba captura la pantalla real).
 *
 * Uso: npm run test:e2e        (compila y ejecuta)
 *      node scripts/e2e.mjs    (usa la compilación existente en out/)
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomBytes } from 'node:crypto'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(import.meta.url)
const VERBOSE = process.argv.includes('--verbose')

const STEP_TIMEOUT_MS = 20_000
const VIDEO_TIMEOUT_MS = 30_000

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function ok(message) {
  console.log(`  \x1b[32m✔\x1b[0m ${message}`)
}

function info(message) {
  console.log(`    \x1b[2m${message}\x1b[0m`)
}

function freePort() {
  return new Promise((resolvePort, reject) => {
    const srv = createServer()
    srv.unref()
    srv.once('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address()
      srv.close(() => resolvePort(port))
    })
  })
}

function appDataDir() {
  if (process.env.APPDATA) return process.env.APPDATA
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Application Support')
  return process.env.XDG_CONFIG_HOME || join(homedir(), '.config')
}

/** Termina un proceso y todos sus hijos. */
function killTree(child) {
  if (!child || child.exitCode !== null || child.pid === undefined) return
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
  } else {
    try {
      process.kill(-child.pid, 'SIGKILL')
    } catch {
      child.kill('SIGKILL')
    }
  }
}

/** Lanza un proceso y guarda su salida (se muestra si la prueba falla). */
function launch(name, command, args, options) {
  const child = spawn(command, args, {
    ...options,
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: process.platform !== 'win32',
    windowsHide: true
  })
  const lines = []
  const collect = (chunk) => {
    for (const line of chunk.toString().split(/\r?\n/)) {
      if (!line.trim()) continue
      lines.push(line)
      if (VERBOSE) console.log(`    [${name}] ${line}`)
    }
  }
  child.stdout.on('data', collect)
  child.stderr.on('data', collect)
  return { name, child, lines }
}

// ---------------------------------------------------------------------------
// Cliente mínimo del Chrome DevTools Protocol
// ---------------------------------------------------------------------------

async function connectPage(label, port) {
  const deadline = Date.now() + STEP_TIMEOUT_MS
  while (Date.now() < deadline) {
    try {
      const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json()
      const page = targets.find((t) => t.type === 'page' && !t.url.startsWith('devtools'))
      if (page) return openCdp(label, page.webSocketDebuggerUrl)
    } catch {
      // Electron aún no escucha.
    }
    await sleep(300)
  }
  throw new Error(`No se pudo conectar a la ventana ${label} (puerto ${port})`)
}

async function openCdp(label, url) {
  const ws = new WebSocket(url)
  await new Promise((res, rej) => {
    ws.addEventListener('open', res, { once: true })
    ws.addEventListener('error', () => rej(new Error(`CDP ${label}: error de conexión`)), { once: true })
  })

  let nextId = 0
  const pending = new Map()
  const consoleLines = []

  ws.addEventListener('message', (event) => {
    const msg = JSON.parse(event.data)
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg)
      pending.delete(msg.id)
    } else if (msg.method === 'Runtime.consoleAPICalled') {
      const text = msg.params.args.map((a) => a.value ?? a.description).join(' ')
      consoleLines.push(`${msg.params.type}: ${text}`)
      if (VERBOSE) console.log(`    [consola ${label}] ${msg.params.type}: ${text}`)
    } else if (msg.method === 'Runtime.exceptionThrown') {
      const d = msg.params.exceptionDetails
      consoleLines.push(`excepción: ${d.exception?.description ?? d.text}`)
    }
  })

  const call = (method, params = {}) =>
    new Promise((res) => {
      const id = ++nextId
      pending.set(id, res)
      ws.send(JSON.stringify({ id, method, params }))
    })

  await call('Runtime.enable')

  return {
    label,
    consoleLines,
    call,
    async evaluate(expression) {
      const msg = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
      if (msg.result?.exceptionDetails) {
        throw new Error(msg.result.exceptionDetails.exception?.description ?? msg.result.exceptionDetails.text)
      }
      return msg.result?.result?.value
    },
    close: () => ws.close()
  }
}

async function waitFor(page, expression, description, timeout = STEP_TIMEOUT_MS) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    try {
      if (await page.evaluate(expression)) return
    } catch {
      // La página puede estar cargando todavía.
    }
    await sleep(200)
  }
  throw new Error(`Tiempo agotado (${timeout / 1000} s) esperando: ${description}`)
}

// Expresiones evaluadas dentro de la página. Se usa textContent (no innerText)
// porque los títulos llevan text-transform: uppercase.
const hasText = (text) => `document.body?.textContent.includes(${JSON.stringify(text)}) ?? false`

const clickButton = (text) => `(() => {
  const button = [...document.querySelectorAll('button')]
    .find((b) => b.textContent.trim().includes(${JSON.stringify(text)}) && !b.disabled)
  if (!button) return false
  button.click()
  return true
})()`

/** Escribe en un <input> controlado por React. */
const setInput = (selector, value) => `(() => {
  const input = document.querySelector(${JSON.stringify(selector)})
  if (!input) return false
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
  setter.call(input, ${JSON.stringify(value)})
  input.dispatchEvent(new Event('input', { bubbles: true }))
  return true
})()`

const videoWidth = `(() => document.querySelector('video')?.videoWidth ?? 0)()`

async function click(page, text) {
  if (!(await page.evaluate(clickButton(text)))) {
    throw new Error(`No se encontró el botón "${text}" en ${page.label}`)
  }
}

async function requestConnection(viewer, targetId, password) {
  if (!(await viewer.evaluate(setInput('#remote-id', targetId)))) throw new Error('No se encontró el campo del ID remoto')
  const hasPasswordField = await viewer.evaluate(`!!document.getElementById('remote-password')`)
  if (password !== undefined && !hasPasswordField) await click(viewer, 'Acceso desatendido')
  if (password === undefined && hasPasswordField) await click(viewer, 'Acceso desatendido')
  if (password !== undefined) {
    await sleep(100)
    if (!(await viewer.evaluate(setInput('#remote-password', password)))) throw new Error('No se encontró el campo de contraseña')
  }
  await sleep(150)
  await click(viewer, 'Conectar')
}

/** Abre un menú de la barra de sesión (por su title) y elige una opción (por su texto). */
async function chooseMenu(page, menuTitle, optionText) {
  const opened = await page.evaluate(`(() => {
    const b = document.querySelector('[data-toolbar] button[title=${JSON.stringify(menuTitle)}]')
    if (!b || b.disabled) return false
    b.click()
    return true
  })()`)
  if (!opened) throw new Error(`Menú "${menuTitle}" no disponible en ${page.label}`)
  await sleep(150)
  const chosen = await page.evaluate(`(() => {
    const b = [...document.querySelectorAll('[data-menu] button')]
      .find((x) => x.textContent.includes(${JSON.stringify(optionText)}) && !x.disabled)
    if (!b) return false
    b.click()
    return true
  })()`)
  if (!chosen) throw new Error(`Opción "${optionText}" no encontrada en el menú "${menuTitle}" de ${page.label}`)
}

/** Selecciona archivos en un <input type=file> mediante CDP (como si los eligiera el usuario). */
async function setInputFiles(page, selector, files) {
  await page.call('DOM.enable')
  const { result: doc } = await page.call('DOM.getDocument', { depth: 0 })
  const { result: found } = await page.call('DOM.querySelector', { nodeId: doc.root.nodeId, selector })
  if (!found?.nodeId) throw new Error(`No se encontró ${selector} en ${page.label}`)
  await page.call('DOM.setFileInputFiles', { nodeId: found.nodeId, files })
  await page.evaluate(`document.querySelector(${JSON.stringify(selector)}).dispatchEvent(new Event('change', { bubbles: true }))`)
}

// ---------------------------------------------------------------------------
// Prueba
// ---------------------------------------------------------------------------

async function main() {
  if (typeof WebSocket !== 'function' || typeof fetch !== 'function') {
    throw new Error('Se necesita Node 22 o superior (WebSocket y fetch globales).')
  }
  if (!existsSync(join(ROOT, 'out', 'main', 'index.js'))) {
    throw new Error('No hay compilación en out/. Ejecuta antes "npm run build" o usa "npm run test:e2e".')
  }
  const tsxCli = join(ROOT, 'server', 'node_modules', 'tsx', 'dist', 'cli.mjs')
  if (!existsSync(tsxCli)) {
    throw new Error('Faltan las dependencias del servidor. Ejecuta "npm run server:install".')
  }
  const electronPath = require('electron')
  if (typeof electronPath !== 'string' || !existsSync(electronPath)) {
    throw new Error('No se encuentra el binario de Electron (revisa node_modules/electron/dist).')
  }

  const [signalingPort, debugPortA, debugPortB] = [await freePort(), await freePort(), await freePort()]
  const runId = randomBytes(3).toString('hex')
  const profiles = { A: `e2e${runId}a`, B: `e2e${runId}b` }
  const profileDirs = Object.values(profiles).map((p) => join(appDataDir(), `RemotoZAS-${p}`))
  const processes = []
  const pages = []
  const tempDir = mkdtempSync(join(tmpdir(), 'remotozas-e2e-'))
  const downloadDirs = { A: join(tempDir, 'descargas-a'), B: join(tempDir, 'descargas-b') }

  const cleanup = () => {
    for (const page of pages) page.close()
    for (const p of processes) killTree(p.child)
  }
  const removeProfiles = async () => {
    // Electron tarda un instante en liberar sus archivos al cerrarse.
    for (let attempt = 0; attempt < 10; attempt++) {
      try {
        for (const dir of [...profileDirs, tempDir]) rmSync(dir, { recursive: true, force: true })
        return
      } catch {
        await sleep(300)
      }
    }
  }
  process.once('SIGINT', () => {
    cleanup()
    process.exit(130)
  })

  console.log(`\nRemotoZAS · prueba E2E (servidor :${signalingPort}, perfiles ${profiles.A}/${profiles.B})\n`)

  try {
    // ----- Servidor de señalización
    const server = launch('servidor', process.execPath, [tsxCli, 'index.ts'], {
      cwd: join(ROOT, 'server'),
      env: { ...process.env, PORT: String(signalingPort), HOST: '127.0.0.1' }
    })
    processes.push(server)
    const healthUrl = `http://127.0.0.1:${signalingPort}/health`
    const serverDeadline = Date.now() + STEP_TIMEOUT_MS
    for (;;) {
      try {
        if ((await fetch(healthUrl)).ok) break
      } catch {
        // Aún arrancando.
      }
      if (Date.now() > serverDeadline) throw new Error('El servidor de señalización no arrancó')
      await sleep(200)
    }
    ok('servidor de señalización arrancado')

    // ----- Instancias de Electron
    const appEnv = { ...process.env }
    delete appEnv.ELECTRON_RENDERER_URL
    delete appEnv.ELECTRON_RUN_AS_NODE
    for (const [label, debugPort] of [
      ['A', debugPortA],
      ['B', debugPortB]
    ]) {
      processes.push(
        launch(label, electronPath, [ROOT, `--remote-debugging-port=${debugPort}`], {
          cwd: ROOT,
          env: {
            ...appEnv,
            REMOTOZAS_PROFILE: profiles[label],
            REMOTOZAS_SIGNALING_URL: `ws://127.0.0.1:${signalingPort}`,
            REMOTOZAS_INPUT_BACKEND: 'none',
            REMOTOZAS_DOWNLOAD_DIR: downloadDirs[label]
          }
        })
      )
    }
    const A = await connectPage('A', debugPortA)
    const B = await connectPage('B', debugPortB)
    pages.push(A, B)

    // ----- 1. Registro
    await waitFor(A, hasText('Listo para conectar'), 'A registrado en el servidor')
    await waitFor(B, hasText('Listo para conectar'), 'B registrado en el servidor')
    const idA = await A.evaluate('window.remotozas.identity.get().then((i) => i.id)')
    const idB = await B.evaluate('window.remotozas.identity.get().then((i) => i.id)')
    if (!/^\d{9}$/.test(idA) || !/^\d{9}$/.test(idB) || idA === idB) {
      throw new Error(`IDs inesperados: A=${idA} B=${idB}`)
    }
    ok(`ambas instancias registradas (A=${idA}, B=${idB})`)

    // ----- 2. Solicitud y aviso de aceptación
    await requestConnection(A, idB)
    await waitFor(A, hasText('Esperando a que'), 'A esperando respuesta')
    await waitFor(B, hasText('Solicitud de conexión entrante'), 'aviso de solicitud en B')
    ok('B recibe el aviso de aceptación')

    // ----- 3. Aceptar → vídeo P2P
    await click(B, 'Aceptar')
    await waitFor(
      A,
      `(() => { const v = document.querySelector('video'); return !!v && v.videoWidth > 0 })()`,
      'vídeo del escritorio remoto en A',
      VIDEO_TIMEOUT_MS
    )
    const resolution = await A.evaluate(
      `(() => { const v = document.querySelector('video'); return v.videoWidth + '×' + v.videoHeight })()`
    )
    ok(`A recibe el escritorio de B por WebRTC (${resolution})`)

    await waitFor(B, hasText('Está viendo tu pantalla'), 'panel de sesión activa en B')
    await waitFor(B, hasText('Control no disponible en este equipo'), 'B sin motor de entrada')
    await waitFor(A, `document.querySelector('[data-toolbar]')?.textContent.includes('Solo ver') ?? false`, 'barra de A en "Solo ver"')
    ok('B muestra la sesión activa y ambos lados reflejan "solo visualización"')

    // ----- 3b. Estadísticas, monitores y calidad
    await waitFor(A, `document.querySelector('[data-stats]')?.textContent.includes('fps') ?? false`, 'estadísticas en A')
    info(`estadísticas: ${await A.evaluate(`document.querySelector('[data-stats]').textContent`)}`)
    ok('A muestra fps, tasa de bits y latencia')

    await chooseMenu(A, 'Cambiar de monitor remoto', 'Pantalla')
    await waitFor(B, hasText('Compartiendo'), 'B vuelve a capturar la pantalla elegida')
    await waitFor(A, `${videoWidth} > 0`, 'vídeo tras cambiar de monitor', VIDEO_TIMEOUT_MS)
    ok('el cambio de monitor recaptura la pantalla sin renegociar')

    const fullWidth = await A.evaluate(videoWidth)
    await chooseMenu(A, 'Calidad y fluidez del vídeo', 'Ahorro de datos')
    await waitFor(A, `${videoWidth} > 0 && ${videoWidth} <= ${Math.ceil(fullWidth / 2) + 2}`, 'resolución reducida en A', VIDEO_TIMEOUT_MS)
    const savedWidth = await A.evaluate(videoWidth)
    await chooseMenu(A, 'Calidad y fluidez del vídeo', 'Equilibrado')
    await waitFor(A, `${videoWidth} === ${fullWidth}`, 'resolución completa en A', VIDEO_TIMEOUT_MS)
    ok(`los perfiles de calidad se aplican en vivo (${fullWidth} px → ${savedWidth} px → ${fullWidth} px)`)

    // ----- 3c. Transferencia de archivos B → A
    const payload = randomBytes(300 * 1024 + 123)
    const sourceFile = join(tempDir, 'prueba e2e.bin')
    writeFileSync(sourceFile, payload)
    await setInputFiles(B, 'input[data-send-files]', [sourceFile])
    await waitFor(A, hasText('Archivo recibido'), 'archivo recibido en A')
    await waitFor(B, `!!document.querySelector('[data-transfer-status="done"]')`, 'envío completado en B')
    const received = readdirSync(downloadDirs.A)
    if (received.length !== 1 || !readFileSync(join(downloadDirs.A, received[0])).equals(payload)) {
      throw new Error(`Archivo recibido incorrecto: ${JSON.stringify(received)}`)
    }
    ok(`archivo de ${payload.length} bytes enviado de B a A e idéntico al original`)

    // ----- 4. Colgar desde A
    await click(A, 'Desconectar')
    await waitFor(A, hasText('Puesto de trabajo remoto'), 'A vuelve al inicio')
    await waitFor(B, hasText('Puesto de trabajo remoto'), 'B vuelve al inicio')
    const stats = await (await fetch(healthUrl)).json()
    if (stats.sessions.active !== 0 || stats.sessions.pending !== 0) {
      throw new Error(`El servidor conserva sesiones abiertas: ${JSON.stringify(stats.sessions)}`)
    }
    ok('la desconexión se propaga a ambos lados y el servidor libera la sesión')

    // ----- 5. Rechazo
    await requestConnection(A, idB)
    await waitFor(B, hasText('Solicitud de conexión entrante'), 'segundo aviso en B')
    await click(B, 'Rechazar')
    await waitFor(A, hasText('ha rechazado la conexión'), 'aviso de rechazo en A')
    ok('el rechazo se notifica a A')

    // ----- 6. Acceso desatendido
    await B.evaluate(
      `window.remotozas.unattended.configure({ enabled: true, allowControl: true, password: 'clave-e2e-123' }).then(() => true)`
    )
    await requestConnection(A, idB, 'contraseña-mala')
    await waitFor(A, hasText('Contraseña incorrecta'), 'aviso de contraseña incorrecta en A')
    await waitFor(A, hasText('Puesto de trabajo remoto'), 'A vuelve al inicio tras el fallo')
    await waitFor(B, hasText('Puesto de trabajo remoto'), 'B vuelve al inicio tras el fallo')
    if (await B.evaluate(hasText('Solicitud de conexión entrante'))) throw new Error('B mostró el aviso en una sesión desatendida')
    ok('una contraseña incorrecta se rechaza sin mostrar aviso en B')

    await requestConnection(A, idB, 'clave-e2e-123')
    await waitFor(A, `${videoWidth} > 0`, 'vídeo en la sesión desatendida', VIDEO_TIMEOUT_MS)
    await waitFor(B, `!!document.querySelector('[data-unattended-badge]')`, 'indicador de sesión desatendida en B')
    if (await B.evaluate(hasText('Solicitud de conexión entrante'))) throw new Error('B mostró el aviso en una sesión desatendida')
    ok('con la contraseña correcta A entra sin intervención en B')

    await click(A, 'Desconectar')
    await waitFor(B, hasText('Puesto de trabajo remoto'), 'B vuelve al inicio')
    ok('la sesión desatendida finaliza correctamente')

    console.log('\n\x1b[32mPrueba E2E superada.\x1b[0m\n')
  } catch (err) {
    console.error(`\n  \x1b[31m✘ ${err instanceof Error ? err.message : String(err)}\x1b[0m\n`)
    for (const page of pages) {
      if (page.consoleLines.length) {
        console.error(`  Consola de ${page.label}:`)
        for (const line of page.consoleLines.slice(-15)) console.error(`    ${line}`)
      }
    }
    for (const p of processes) {
      if (p.lines.length) {
        console.error(`  Salida de ${p.name}:`)
        for (const line of p.lines.slice(-15)) console.error(`    ${line}`)
      }
    }
    process.exitCode = 1
  } finally {
    cleanup()
    await removeProfiles()
    info('procesos cerrados y perfiles temporales eliminados')
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
