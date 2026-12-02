import { useCallback, useEffect, useRef, useState } from 'react'
import type { NoticeKind } from './useWebRTC'

export interface Notice {
  id: number
  kind: NoticeKind
  text: string
}

const LIFETIME_MS = 5_000
const MAX_VISIBLE = 4

/** Notificaciones tipo "toast" que desaparecen solas. */
export function useNotices(): {
  notices: Notice[]
  push: (kind: NoticeKind, text: string) => void
  dismiss: (id: number) => void
} {
  const [notices, setNotices] = useState<Notice[]>([])
  const nextId = useRef(1)
  const timers = useRef(new Map<number, number>())

  const dismiss = useCallback((id: number) => {
    const timer = timers.current.get(id)
    if (timer !== undefined) window.clearTimeout(timer)
    timers.current.delete(id)
    setNotices((prev) => prev.filter((n) => n.id !== id))
  }, [])

  const push = useCallback(
    (kind: NoticeKind, text: string) => {
      const id = nextId.current++
      setNotices((prev) => [...prev.filter((n) => n.text !== text), { id, kind, text }].slice(-MAX_VISIBLE))
      timers.current.set(
        id,
        window.setTimeout(() => dismiss(id), LIFETIME_MS)
      )
    },
    [dismiss]
  )

  useEffect(() => {
    const map = timers.current
    return () => {
      for (const timer of map.values()) window.clearTimeout(timer)
      map.clear()
    }
  }, [])

  return { notices, push, dismiss }
}
