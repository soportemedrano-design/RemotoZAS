import { isValidPeerId } from '@shared/signaling'

const STORAGE_KEY = 'remotozas.recent'
const MAX_RECENT = 6

/** Últimos IDs a los que se conectó este puesto (localStorage, por perfil). */
export function loadRecent(): string[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]')
    if (!Array.isArray(raw)) return []
    return raw.filter((v): v is string => typeof v === 'string' && isValidPeerId(v)).slice(0, MAX_RECENT)
  } catch {
    return []
  }
}

export function pushRecent(id: string): string[] {
  const next = [id, ...loadRecent().filter((v) => v !== id)].slice(0, MAX_RECENT)
  localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  return next
}

export function removeRecent(id: string): string[] {
  const next = loadRecent().filter((v) => v !== id)
  localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  return next
}
