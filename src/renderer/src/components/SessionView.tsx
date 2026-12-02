import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react'
import {
  ClipboardCopy,
  ClipboardX,
  Gauge,
  Keyboard,
  Loader2,
  LockKeyhole,
  Maximize,
  Minimize,
  Monitor,
  MousePointer2,
  MousePointerBan,
  Paperclip,
  PhoneOff,
  Upload,
  Wifi,
  WifiOff
} from 'lucide-react'
import { QUALITY_PRESETS, QUALITY_SETTINGS, type QualityPreset } from '@shared/channel'
import { SPECIAL_KEY_COMBOS, type RemoteInputEvent } from '@shared/input'
import { formatPeerId } from '@shared/signaling'
import type { WebRTCApi } from '../hooks/useWebRTC'
import { relativeVideoPosition, toMouseButton, WheelAccumulator } from '../lib/input-capture'
import type { SessionStats } from '../lib/rtc-stats'
import { Menu } from './Menu'
import { TransfersPanel } from './TransfersPanel'

const SAS_ID = 'ctrl-alt-del'

const ROUTE_LABEL: Record<SessionStats['route'], string> = {
  'directa-lan': 'directa (LAN)',
  directa: 'directa',
  retransmitida: 'vía TURN',
  desconocida: ''
}

function formatStats(stats: SessionStats | null): string {
  if (!stats) return ''
  const parts: string[] = []
  if (stats.fps !== null) parts.push(`${stats.fps} fps`)
  if (stats.bitrateKbps !== null) parts.push(`${(stats.bitrateKbps / 1000).toFixed(1)} Mbps`)
  if (stats.rttMs !== null) parts.push(`${stats.rttMs} ms`)
  if (ROUTE_LABEL[stats.route]) parts.push(ROUTE_LABEL[stats.route])
  return parts.join(' · ')
}

/** Vista a pantalla completa del escritorio remoto (lado visor). */
export function SessionView({ rtc }: { rtc: WebRTCApi }) {
  const session = rtc.state
  const videoRef = useRef<HTMLVideoElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [fullscreen, setFullscreen] = useState(false)
  const [hasFrames, setHasFrames] = useState(false)
  const [dragging, setDragging] = useState(false)

  const connected = session.phase === 'connected' && !session.awaitingAuth
  const controlPossible = session.hostAllowsControl && session.controlAvailable
  const controlActive = connected && hasFrames && controlPossible && session.viewerControlEnabled
  const clipboardActive = connected && session.hostAllowsControl && session.clipboardSync

  // Referencias actualizadas para los listeners nativos.
  const onInputRef = useRef(rtc.sendInput)
  onInputRef.current = rtc.sendInput
  const controlActiveRef = useRef(controlActive)
  controlActiveRef.current = controlActive

  const send = useCallback((event: RemoteInputEvent) => {
    if (controlActiveRef.current) onInputRef.current(event)
  }, [])

  // ---------------------------------------------------------------- vídeo
  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    video.srcObject = session.remoteStream
    setHasFrames(false)
    if (session.remoteStream) void video.play().catch(() => undefined)
  }, [session.remoteStream])

  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    const update = (): void => setHasFrames(video.videoWidth > 0)
    video.addEventListener('resize', update)
    video.addEventListener('loadeddata', update)
    return () => {
      video.removeEventListener('resize', update)
      video.removeEventListener('loadeddata', update)
    }
  }, [])

  // ------------------------------------------------------- pantalla completa
  useEffect(() => {
    const off = window.remotozas.window.onFullscreenChange(setFullscreen)
    return () => {
      off()
      void window.remotozas.window.setFullscreen(false)
    }
  }, [])

  // ----------------------------------------------------------------- ratón
  useEffect(() => {
    const video = videoRef.current
    if (!video) return

    let pendingMove: { x: number; y: number } | null = null
    let frame: number | null = null
    const wheel = new WheelAccumulator()

    const flushMove = (): void => {
      frame = null
      if (pendingMove) send({ t: 'move', x: pendingMove.x, y: pendingMove.y })
      pendingMove = null
    }

    const clampedPosition = (e: PointerEvent): { x: number; y: number } | null => {
      const pos = relativeVideoPosition(video, e.clientX, e.clientY)
      if (pos) return pos
      // Fuera de la imagen con el botón pulsado (pointer capture): se ajusta al borde.
      if (video.hasPointerCapture(e.pointerId)) {
        const rect = video.getBoundingClientRect()
        const vw = video.videoWidth
        const vh = video.videoHeight
        if (!vw || !vh) return null
        const scale = Math.min(rect.width / vw, rect.height / vh)
        const left = rect.left + (rect.width - vw * scale) / 2
        const top = rect.top + (rect.height - vh * scale) / 2
        return {
          x: Math.min(1, Math.max(0, (e.clientX - left) / (vw * scale))),
          y: Math.min(1, Math.max(0, (e.clientY - top) / (vh * scale)))
        }
      }
      return null
    }

    const onPointerMove = (e: PointerEvent): void => {
      if (!controlActiveRef.current) return
      const pos = clampedPosition(e)
      if (!pos) return
      pendingMove = pos
      if (frame === null) frame = requestAnimationFrame(flushMove)
    }

    const onPointerDown = (e: PointerEvent): void => {
      containerRef.current?.focus()
      if (!controlActiveRef.current) return
      const button = toMouseButton(e.button)
      const pos = relativeVideoPosition(video, e.clientX, e.clientY)
      if (!button || !pos) return
      e.preventDefault()
      video.setPointerCapture(e.pointerId)
      send({ t: 'button', button, down: true, x: pos.x, y: pos.y })
    }

    const onPointerUp = (e: PointerEvent): void => {
      const button = toMouseButton(e.button)
      const pos = clampedPosition(e)
      if (video.hasPointerCapture(e.pointerId)) video.releasePointerCapture(e.pointerId)
      if (!button || !pos) return
      send({ t: 'button', button, down: false, x: pos.x, y: pos.y })
    }

    const onWheel = (e: WheelEvent): void => {
      if (!controlActiveRef.current) return
      e.preventDefault()
      const steps = wheel.push(e)
      if (steps) send({ t: 'wheel', dx: steps.dx, dy: steps.dy })
    }

    const onContextMenu = (e: MouseEvent): void => e.preventDefault()

    video.addEventListener('pointermove', onPointerMove)
    video.addEventListener('pointerdown', onPointerDown)
    video.addEventListener('pointerup', onPointerUp)
    video.addEventListener('wheel', onWheel, { passive: false })
    video.addEventListener('contextmenu', onContextMenu)
    return () => {
      if (frame !== null) cancelAnimationFrame(frame)
      video.removeEventListener('pointermove', onPointerMove)
      video.removeEventListener('pointerdown', onPointerDown)
      video.removeEventListener('pointerup', onPointerUp)
      video.removeEventListener('wheel', onWheel)
      video.removeEventListener('contextmenu', onContextMenu)
    }
  }, [send])

  // --------------------------------------------------------------- teclado
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!controlActiveRef.current || !e.code) return
      // Las pulsaciones dentro de la barra de herramientas no se reenvían.
      if (e.target instanceof HTMLElement && e.target.closest('[data-toolbar]')) return
      e.preventDefault()
      e.stopPropagation()
      // El sistema del host genera su propia autorrepetición.
      if (e.type === 'keydown' && e.repeat) return
      send({ t: 'key', code: e.code, down: e.type === 'keydown' })
    }
    const onBlur = (): void => send({ t: 'release-all' })

    window.addEventListener('keydown', onKey, true)
    window.addEventListener('keyup', onKey, true)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('keyup', onKey, true)
      window.removeEventListener('blur', onBlur)
    }
  }, [send])

  // Al perder el control, soltar todo lo que pudiera quedar pulsado en el host.
  useEffect(() => {
    if (!controlActive) return
    containerRef.current?.focus()
    return () => onInputRef.current({ t: 'release-all' })
  }, [controlActive])

  // -------------------------------------------------------------- archivos
  const sendFileList = (list: FileList | null): void => {
    if (list && list.length > 0) rtc.sendFiles([...list])
  }

  const onDragOver = (e: DragEvent): void => {
    if (!connected || !e.dataTransfer.types.includes('Files')) return
    e.preventDefault()
    setDragging(true)
  }

  const onDrop = (e: DragEvent): void => {
    e.preventDefault()
    setDragging(false)
    if (connected) sendFileList(e.dataTransfer.files)
  }

  // ---------------------------------------------------------------- menús
  const keyItems = [
    {
      id: SAS_ID,
      label: 'Ctrl + Alt + Supr',
      disabled: !session.sasAvailable || !controlActive,
      ...(session.sasAvailable
        ? {}
        : { description: 'Requiere el servicio de RemotoZAS en el equipo remoto (no instalado)' })
    },
    ...SPECIAL_KEY_COMBOS.map((c) => ({ id: c.id, label: c.label, disabled: !controlActive }))
  ]

  const onSpecialKey = (id: string): void => {
    const combo = SPECIAL_KEY_COMBOS.find((c) => c.id === id)
    if (combo) rtc.sendInput({ t: 'combo', codes: combo.codes })
  }

  const screenItems = session.screens.map((s) => ({
    id: s.id,
    label: s.name,
    description: s.width > 0 ? `${s.width}×${s.height}` : undefined,
    checked: s.id === session.activeScreenId
  }))

  const qualityItems = QUALITY_PRESETS.map((p) => ({
    id: p,
    label: QUALITY_SETTINGS[p].label,
    description: QUALITY_SETTINGS[p].description,
    checked: p === session.quality
  }))

  const connectionOk = session.connectionState === 'connected'
  const statsText = formatStats(session.stats)

  return (
    <div
      ref={containerRef}
      tabIndex={-1}
      onDragOver={onDragOver}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
      className="relative h-full w-full bg-black outline-none"
    >
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted
        className={`h-full w-full object-contain ${controlActive ? 'cursor-default' : 'cursor-not-allowed'}`}
      />

      {(!connected || !hasFrames) && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-slate-300">
          {session.awaitingAuth ? (
            <>
              <LockKeyhole size={36} className="text-brand-500" />
              <div className="text-lg">Verificando la contraseña de acceso desatendido…</div>
            </>
          ) : (
            <>
              <Loader2 size={36} className="animate-spin text-brand-500" />
              <div className="text-lg">Conectando con {session.peerId ? formatPeerId(session.peerId) : '…'}</div>
              <div className="text-sm text-slate-500">
                {session.phase === 'connected' ? 'Esperando la imagen del escritorio remoto…' : 'Negociando conexión directa (WebRTC)…'}
              </div>
            </>
          )}
        </div>
      )}

      {dragging && (
        <div className="pointer-events-none absolute inset-4 z-10 flex items-center justify-center rounded-xl border-2 border-dashed border-brand-500 bg-black/60 text-lg text-white">
          <Upload size={28} className="mr-3" />
          Suelta los archivos para enviarlos al equipo remoto
        </div>
      )}

      {/* Barra superior flotante */}
      <div
        data-toolbar
        className="absolute left-1/2 top-3 z-10 flex -translate-x-1/2 items-center gap-1 rounded-lg border border-panel-600 bg-panel-800/90 p-1.5 shadow-xl backdrop-blur"
      >
        <div className="flex items-center gap-2 px-2 text-sm">
          {connectionOk ? <Wifi size={16} className="text-emerald-400" /> : <WifiOff size={16} className="text-amber-400" />}
          <span className="font-mono font-semibold">{session.peerId ? formatPeerId(session.peerId) : ''}</span>
          {session.mode === 'unattended' && (
            <span className="rounded bg-panel-600 px-1.5 py-0.5 text-[10px] uppercase tracking-wider text-slate-300">desatendida</span>
          )}
          {statsText && (
            <span className="hidden whitespace-nowrap text-xs text-slate-500 lg:inline" data-stats>
              {statsText}
            </span>
          )}
        </div>

        <div className="mx-1 h-6 w-px bg-panel-600" />

        <button
          type="button"
          disabled={!controlPossible || !connected}
          onClick={() => rtc.setViewerControlEnabled(!session.viewerControlEnabled)}
          className={`btn px-3 py-1.5 ${
            controlActive ? 'bg-emerald-600/80 text-white hover:bg-emerald-600' : 'bg-panel-700 text-slate-300 hover:bg-panel-600'
          }`}
          title={
            !session.controlAvailable
              ? 'El equipo remoto no tiene control de entrada disponible'
              : !session.hostAllowsControl
                ? 'El equipo remoto no permite el control'
                : session.viewerControlEnabled
                  ? 'Desactivar control remoto'
                  : 'Activar control remoto'
          }
        >
          {controlActive ? <MousePointer2 size={16} /> : <MousePointerBan size={16} />}
          {controlActive ? 'Control activo' : 'Solo ver'}
        </button>

        <Menu
          icon={<Monitor size={16} />}
          label="Pantalla"
          title="Cambiar de monitor remoto"
          heading="Pantalla del equipo remoto"
          items={screenItems}
          disabled={!connected || session.screens.length === 0}
          onSelect={rtc.selectScreen}
        />

        <Menu
          icon={<Gauge size={16} />}
          label={QUALITY_SETTINGS[session.quality].label}
          title="Calidad y fluidez del vídeo"
          heading="Calidad y fluidez"
          items={qualityItems}
          disabled={!connected}
          onSelect={(id) => rtc.setQuality(id as QualityPreset)}
        />

        <Menu
          icon={<Keyboard size={16} />}
          label="Teclas"
          title="Enviar combinaciones de teclas especiales"
          heading="Teclas especiales"
          items={keyItems}
          disabled={!connected}
          onSelect={onSpecialKey}
        />

        <button
          type="button"
          disabled={!connected || !session.hostAllowsControl}
          onClick={() => rtc.setClipboardSync(!session.clipboardSync)}
          className={`btn px-3 py-1.5 ${clipboardActive ? 'bg-sky-600/70 text-white hover:bg-sky-600' : 'bg-panel-700 text-slate-300 hover:bg-panel-600'}`}
          title={
            !session.hostAllowsControl
              ? 'El portapapeles compartido requiere que el equipo remoto permita el control'
              : session.clipboardSync
                ? 'Portapapeles compartido activo (pulsa para desactivarlo)'
                : 'Activar portapapeles compartido'
          }
        >
          {clipboardActive ? <ClipboardCopy size={16} /> : <ClipboardX size={16} />}
        </button>

        <button
          type="button"
          disabled={!connected}
          onClick={() => fileInputRef.current?.click()}
          className="btn bg-panel-700 px-3 py-1.5 text-slate-300 hover:bg-panel-600"
          title="Enviar archivos al equipo remoto (también puedes arrastrarlos)"
        >
          <Paperclip size={16} />
        </button>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          hidden
          data-send-files
          onChange={(e) => {
            sendFileList(e.target.files)
            e.target.value = ''
          }}
        />

        <div className="mx-1 h-6 w-px bg-panel-600" />

        <button
          type="button"
          onClick={() => void window.remotozas.window.toggleFullscreen()}
          className="btn bg-panel-700 px-3 py-1.5 text-slate-300 hover:bg-panel-600"
          title={fullscreen ? 'Salir de pantalla completa' : 'Pantalla completa'}
        >
          {fullscreen ? <Minimize size={16} /> : <Maximize size={16} />}
        </button>

        <button type="button" onClick={rtc.hangup} className="btn bg-red-600 px-3 py-1.5 text-white hover:bg-red-500" title="Desconectar">
          <PhoneOff size={16} />
          <span className="hidden lg:inline">Desconectar</span>
        </button>
      </div>

      <TransfersPanel
        transfers={session.transfers}
        onCancel={rtc.cancelTransfer}
        onClear={rtc.clearTransfers}
        className="absolute bottom-4 left-4 z-10"
      />
    </div>
  )
}
