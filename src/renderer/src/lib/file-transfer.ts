import {
  FILE_BUFFER_HIGH,
  FILE_BUFFER_LOW,
  FILE_CHUNK_SIZE,
  MAX_FILE_SIZE,
  parseFileControl,
  type FileControlMessage,
  type TransferInfo
} from '@shared/files'

type Notify = (kind: 'info' | 'success' | 'warning' | 'error', text: string) => void

interface Outgoing {
  info: TransferInfo
  file: File
  cancelled: boolean
}

interface Incoming {
  info: TransferInfo
  /** Identificador local del archivo abierto en el main (null mientras se abre). */
  localId: string | null
  pending: ArrayBuffer[]
  failed: boolean
}

function newId(): string {
  return crypto.randomUUID()
}

/**
 * Envío y recepción de archivos por un DataChannel dedicado. Cada lado envía
 * sus archivos de uno en uno; los trozos binarios pertenecen siempre al archivo
 * entrante en curso. La escritura a disco la hace el proceso main.
 */
export class FileTransferManager {
  private readonly outgoing: Outgoing[] = []
  private readonly finished: TransferInfo[] = []
  private incoming: Incoming | null = null
  private sending = false
  private disposed = false
  /** Si es false, se rechazan los archivos entrantes (p. ej. host sin permiso). */
  acceptIncoming = false

  constructor(
    private readonly channel: RTCDataChannel,
    private readonly onUpdate: (transfers: TransferInfo[]) => void,
    private readonly notify: Notify
  ) {
    channel.binaryType = 'arraybuffer'
    channel.bufferedAmountLowThreshold = FILE_BUFFER_LOW
    channel.onmessage = (event: MessageEvent) => this.onMessage(event.data)
  }

  get isOpen(): boolean {
    return this.channel.readyState === 'open'
  }

  /** Encola archivos para enviarlos al otro equipo. */
  send(files: File[]): void {
    for (const file of files) {
      if (file.size > MAX_FILE_SIZE) {
        this.notify('warning', `"${file.name}" supera el máximo de 4 GiB y no se enviará.`)
        continue
      }
      this.outgoing.push({
        file,
        cancelled: false,
        info: { id: newId(), direction: 'send', name: file.name, size: file.size, transferred: 0, status: 'queued' }
      })
    }
    this.emit()
    void this.pump()
  }

  cancel(id: string): void {
    const out = this.outgoing.find((o) => o.info.id === id)
    if (out) {
      out.cancelled = true
      if (out.info.status === 'queued') {
        this.complete(out.info, 'cancelled')
        this.outgoing.splice(this.outgoing.indexOf(out), 1)
      } else {
        this.sendControl({ t: 'file-cancel', id })
      }
      this.emit()
      return
    }
    if (this.incoming?.info.id === id) {
      this.sendControl({ t: 'file-cancel', id })
      void this.abortIncoming('cancelled')
    }
  }

  clearFinished(): void {
    this.finished.length = 0
    this.emit()
  }

  dispose(): void {
    this.disposed = true
    this.channel.onmessage = null
    for (const out of this.outgoing) {
      out.cancelled = true
      if (out.info.status === 'queued' || out.info.status === 'active') this.complete(out.info, 'cancelled')
    }
    this.outgoing.length = 0
    if (this.incoming) void this.abortIncoming('cancelled')
  }

  // ---------------------------------------------------------------- envío

  private async pump(): Promise<void> {
    if (this.sending) return
    this.sending = true
    try {
      for (let out = this.outgoing[0]; out; out = this.outgoing[0]) {
        if (this.disposed) return
        if (!this.isOpen) {
          await new Promise((r) => setTimeout(r, 300))
          continue
        }
        await this.sendOne(out)
        if (out.info.status === 'active') {
          // Esperando la confirmación del receptor (file-saved / file-error).
          await this.waitForReceipt(out)
        }
        this.outgoing.shift()
        this.emit()
      }
    } finally {
      this.sending = false
    }
  }

  private async sendOne(out: Outgoing): Promise<void> {
    if (out.cancelled) return
    out.info.status = 'active'
    this.emit()
    this.sendControl({ t: 'file-start', id: out.info.id, name: out.file.name, size: out.file.size })

    let lastEmit = 0
    for (let offset = 0; offset < out.file.size; offset += FILE_CHUNK_SIZE) {
      if (out.cancelled || this.disposed) {
        this.complete(out.info, 'cancelled')
        return
      }
      if (this.channel.bufferedAmount > FILE_BUFFER_HIGH) await this.waitForDrain()
      if (!this.isOpen) {
        this.complete(out.info, 'error', 'Se cerró la conexión')
        return
      }
      const chunk = await out.file.slice(offset, offset + FILE_CHUNK_SIZE).arrayBuffer()
      this.channel.send(chunk)
      out.info.transferred = Math.min(out.file.size, offset + chunk.byteLength)
      if (Date.now() - lastEmit > 150) {
        lastEmit = Date.now()
        this.emit()
      }
    }
    this.sendControl({ t: 'file-end', id: out.info.id })
    out.info.transferred = out.file.size
    this.emit()
  }

  private waitForDrain(): Promise<void> {
    return new Promise((resolve) => {
      const done = (): void => {
        this.channel.removeEventListener('bufferedamountlow', done)
        this.channel.removeEventListener('close', done)
        resolve()
      }
      this.channel.addEventListener('bufferedamountlow', done)
      this.channel.addEventListener('close', done)
    })
  }

  private readonly receipts = new Map<string, () => void>()

  private waitForReceipt(out: Outgoing): Promise<void> {
    return new Promise((resolve) => {
      const timer = window.setTimeout(() => {
        this.receipts.delete(out.info.id)
        if (out.info.status === 'active') this.complete(out.info, 'error', 'Sin confirmación del otro equipo')
        resolve()
      }, 60_000)
      this.receipts.set(out.info.id, () => {
        window.clearTimeout(timer)
        resolve()
      })
    })
  }

  private settleOutgoing(id: string, status: 'done' | 'error' | 'cancelled', error?: string): void {
    const out = this.outgoing.find((o) => o.info.id === id)
    if (!out || out.info.status !== 'active') return
    out.cancelled = status !== 'done'
    this.complete(out.info, status, error)
    if (status === 'done') this.notify('success', `"${out.info.name}" enviado.`)
    else if (status === 'error') this.notify('error', `No se pudo enviar "${out.info.name}": ${error ?? 'error'}`)
    const receipt = this.receipts.get(id)
    this.receipts.delete(id)
    receipt?.()
  }

  // ------------------------------------------------------------- recepción

  private onMessage(data: unknown): void {
    if (this.disposed) return
    if (data instanceof ArrayBuffer) {
      this.onChunk(data)
      return
    }
    if (typeof data !== 'string') return
    let parsed: unknown
    try {
      parsed = JSON.parse(data)
    } catch {
      return
    }
    const msg = parseFileControl(parsed)
    if (msg) void this.onControl(msg)
  }

  private async onControl(msg: FileControlMessage): Promise<void> {
    switch (msg.t) {
      case 'file-start':
        await this.startIncoming(msg.id, msg.name, msg.size)
        return
      case 'file-end':
        await this.finishIncoming(msg.id)
        return
      case 'file-cancel':
        if (this.incoming?.info.id === msg.id) {
          this.notify('warning', `El otro equipo canceló "${this.incoming.info.name}".`)
          await this.abortIncoming('cancelled')
        } else {
          this.settleOutgoing(msg.id, 'cancelled')
        }
        return
      case 'file-saved':
        this.settleOutgoing(msg.id, 'done')
        return
      case 'file-error':
        this.settleOutgoing(msg.id, 'error', msg.message)
        return
    }
  }

  private async startIncoming(id: string, name: string, size: number): Promise<void> {
    if (this.incoming) await this.abortIncoming('error', 'Transferencia interrumpida por otra nueva')
    const info: TransferInfo = { id, direction: 'receive', name, size, transferred: 0, status: 'active' }
    if (!this.acceptIncoming) {
      this.sendControl({ t: 'file-error', id, message: 'El otro equipo no admite recibir archivos ahora' })
      this.complete(info, 'error', 'Recepción no permitida')
      this.incoming = { info, localId: null, pending: [], failed: true }
      return
    }
    const entry: Incoming = { info, localId: null, pending: [], failed: false }
    this.incoming = entry
    this.emit()
    try {
      entry.localId = await window.remotozas.files.begin(name, size)
      for (const chunk of entry.pending) window.remotozas.files.chunk(entry.localId, chunk)
      entry.pending = []
    } catch (err) {
      entry.failed = true
      const message = err instanceof Error ? err.message : String(err)
      this.sendControl({ t: 'file-error', id, message })
      this.complete(info, 'error', message)
    }
  }

  private onChunk(data: ArrayBuffer): void {
    const entry = this.incoming
    if (!entry || entry.failed) return
    entry.info.transferred += data.byteLength
    if (entry.localId) window.remotozas.files.chunk(entry.localId, data)
    else entry.pending.push(data)
    this.emitThrottled()
  }

  private async finishIncoming(id: string): Promise<void> {
    const entry = this.incoming
    if (!entry || entry.info.id !== id) return
    this.incoming = null
    if (entry.failed || !entry.localId) return
    try {
      const path = await window.remotozas.files.end(entry.localId)
      entry.info.savedPath = path
      this.complete(entry.info, 'done')
      this.sendControl({ t: 'file-saved', id })
      this.notify('success', `Archivo recibido: "${entry.info.name}"`)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      this.complete(entry.info, 'error', message)
      this.sendControl({ t: 'file-error', id, message })
    }
  }

  private async abortIncoming(status: 'cancelled' | 'error', error?: string): Promise<void> {
    const entry = this.incoming
    if (!entry) return
    this.incoming = null
    entry.failed = true
    if (entry.localId) await window.remotozas.files.cancel(entry.localId).catch(() => undefined)
    if (entry.info.status === 'active') this.complete(entry.info, status, error)
  }

  // ------------------------------------------------------------- utilidades

  private sendControl(msg: FileControlMessage): void {
    if (this.isOpen) this.channel.send(JSON.stringify(msg))
  }

  private complete(info: TransferInfo, status: TransferInfo['status'], error?: string): void {
    info.status = status
    if (error) info.error = error
    if (!this.finished.includes(info)) this.finished.push(info)
    this.emit()
  }

  private lastEmit = 0
  private emitThrottled(): void {
    if (Date.now() - this.lastEmit > 150) this.emit()
  }

  private emit(): void {
    this.lastEmit = Date.now()
    const active = [
      ...(this.incoming && !this.incoming.failed ? [this.incoming.info] : []),
      ...this.outgoing.filter((o) => o.info.status === 'queued' || o.info.status === 'active').map((o) => o.info)
    ]
    const list = [...this.finished.filter((f) => !active.includes(f)), ...active].slice(-20)
    this.onUpdate(list.map((t) => ({ ...t })))
  }
}
