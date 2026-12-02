import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Loader2,
  Maximize,
  Minimize,
  MousePointer2,
  MousePointerBan,
  PhoneOff,
  Wifi,
  WifiOff
} from 'lucide-react'
import type { RemoteInputEvent } from '@shared/input'
import { formatPeerId } from '@shared/signaling'
import type { SessionState } from '../hooks/useWebRTC'
import { relativeVideoPosition, toMouseButton, WheelAccumulator } from '../lib/input-capture'

interface SessionViewProps {
  session: SessionState
  onHangup: () => void
  onToggleViewerControl: (enabled: boolean) => void
  onInput: (event: RemoteInputEvent) => void
}

/** Vista a pantalla completa del escritorio remoto (lado visor). */
export function SessionView({ session, onHangup, onToggleViewerControl, onInput }: SessionViewProps) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const [fullscreen, setFullscreen] = useState(false)
  const [resolution, setResolution] = useState<string | null>(null)

  const connected = session.phase === 'connected' && session.remoteStream !== null
  const controlPossible = session.hostAllowsControl && session.controlAvailable
  const controlActive = connected && controlPossible && session.viewerControlEnabled

  // Mantener la referencia más reciente para los listeners nativos.
  const onInputRef = useRef(onInput)
  onInputRef.current = onInput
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
    if (session.remoteStream) void video.play().catch(() => undefined)
  }, [session.remoteStream])

  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    const update = (): void => {
      if (video.videoWidth > 0) setResolution(`${video.videoWidth}×${video.videoHeight}`)
    }
    video.addEventListener('resize', update)
    video.addEventListener('loadedmetadata', update)
    return () => {
      video.removeEventListener('resize', update)
      video.removeEventListener('loadedmetadata', update)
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

  const connectionOk = session.connectionState === 'connected'

  return (
    <div ref={containerRef} tabIndex={-1} className="relative h-full w-full bg-black outline-none">
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted
        className={`h-full w-full object-contain ${controlActive ? 'cursor-default' : 'cursor-not-allowed'}`}
      />

      {!connected && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-slate-300">
          <Loader2 size={36} className="animate-spin text-brand-500" />
          <div className="text-lg">Conectando con {session.peerId ? formatPeerId(session.peerId) : '…'}</div>
          <div className="text-sm text-slate-500">Negociando conexión directa (WebRTC)…</div>
        </div>
      )}

      {/* Barra superior flotante */}
      <div
        data-toolbar
        className="absolute left-1/2 top-3 z-10 flex -translate-x-1/2 items-center gap-1 rounded-lg border border-panel-600 bg-panel-800/90 p-1.5 shadow-xl backdrop-blur"
      >
        <div className="flex items-center gap-2 px-3 text-sm">
          {connectionOk ? <Wifi size={16} className="text-emerald-400" /> : <WifiOff size={16} className="text-amber-400" />}
          <span className="font-mono font-semibold">{session.peerId ? formatPeerId(session.peerId) : ''}</span>
          {resolution && <span className="text-xs text-slate-500">{resolution}</span>}
        </div>

        <div className="mx-1 h-6 w-px bg-panel-600" />

        <button
          type="button"
          disabled={!controlPossible}
          onClick={() => onToggleViewerControl(!session.viewerControlEnabled)}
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

        <button
          type="button"
          onClick={() => void window.remotozas.window.toggleFullscreen()}
          className="btn bg-panel-700 px-3 py-1.5 text-slate-300 hover:bg-panel-600"
          title={fullscreen ? 'Salir de pantalla completa' : 'Pantalla completa'}
        >
          {fullscreen ? <Minimize size={16} /> : <Maximize size={16} />}
        </button>

        <button type="button" onClick={onHangup} className="btn bg-red-600 px-3 py-1.5 text-white hover:bg-red-500" title="Desconectar">
          <PhoneOff size={16} />
          Desconectar
        </button>
      </div>
    </div>
  )
}
