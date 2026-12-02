import { consoleLogger, startSignalingServer } from './src/signaling-server.js'

function readPort(value: string | undefined, fallback: number): number {
  if (value === undefined || value.trim() === '') return fallback
  const port = Number(value)
  if (!Number.isInteger(port) || port < 0 || port > 65_535) {
    throw new Error(`PORT inválido: "${value}"`)
  }
  return port
}

const server = await startSignalingServer({
  port: readPort(process.env.PORT, 8080),
  host: process.env.HOST ?? '0.0.0.0',
  requestTimeoutMs: readPort(process.env.REQUEST_TIMEOUT_MS, 30_000),
  logger: consoleLogger
})

let shuttingDown = false
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return
  shuttingDown = true
  consoleLogger.info(`Recibida señal ${signal}, cerrando...`)
  try {
    await server.close()
    process.exit(0)
  } catch (err) {
    consoleLogger.error(`Error al cerrar: ${(err as Error).message}`)
    process.exit(1)
  }
}

process.on('SIGINT', () => void shutdown('SIGINT'))
process.on('SIGTERM', () => void shutdown('SIGTERM'))
