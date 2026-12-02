function stamp(): string {
  return new Date().toISOString()
}

export const log = {
  info(message: string): void {
    console.log(`[${stamp()}] [main] ${message}`)
  },
  warn(message: string): void {
    console.warn(`[${stamp()}] [main] AVISO ${message}`)
  },
  error(message: string, err?: unknown): void {
    const detail = err instanceof Error ? ` — ${err.stack ?? err.message}` : err !== undefined ? ` — ${String(err)}` : ''
    console.error(`[${stamp()}] [main] ERROR ${message}${detail}`)
  }
}
