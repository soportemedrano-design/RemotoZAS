export type ConnectionRoute = 'directa-lan' | 'directa' | 'retransmitida' | 'desconocida'

export interface SessionStats {
  fps: number | null
  bitrateKbps: number | null
  rttMs: number | null
  width: number | null
  height: number | null
  route: ConnectionRoute
}

interface Sample {
  bytes: number
  timestamp: number
}

/** Calcula estadísticas del vídeo recibido a partir de `getStats()` (lado visor). */
export class StatsSampler {
  private last: Sample | null = null

  async sample(pc: RTCPeerConnection): Promise<SessionStats> {
    const report = await pc.getStats()
    let fps: number | null = null
    let bitrateKbps: number | null = null
    let width: number | null = null
    let height: number | null = null
    let rttMs: number | null = null
    let route: ConnectionRoute = 'desconocida'
    let localCandidateId: string | null = null

    report.forEach((stat: Record<string, unknown>) => {
      if (stat.type === 'inbound-rtp' && stat.kind === 'video') {
        if (typeof stat.framesPerSecond === 'number') fps = Math.round(stat.framesPerSecond)
        if (typeof stat.frameWidth === 'number') width = stat.frameWidth
        if (typeof stat.frameHeight === 'number') height = stat.frameHeight
        const bytes = typeof stat.bytesReceived === 'number' ? stat.bytesReceived : null
        const timestamp = typeof stat.timestamp === 'number' ? stat.timestamp : null
        if (bytes !== null && timestamp !== null) {
          if (this.last && timestamp > this.last.timestamp && bytes >= this.last.bytes) {
            bitrateKbps = Math.round(((bytes - this.last.bytes) * 8) / (timestamp - this.last.timestamp))
          }
          this.last = { bytes, timestamp }
        }
      } else if (stat.type === 'candidate-pair' && (stat.nominated === true || stat.selected === true) && stat.state === 'succeeded') {
        if (typeof stat.currentRoundTripTime === 'number') rttMs = Math.round(stat.currentRoundTripTime * 1000)
        if (typeof stat.localCandidateId === 'string') localCandidateId = stat.localCandidateId
      }
    })

    if (localCandidateId) {
      const local = report.get(localCandidateId) as Record<string, unknown> | undefined
      const type = local?.candidateType
      route = type === 'relay' ? 'retransmitida' : type === 'host' ? 'directa-lan' : type ? 'directa' : 'desconocida'
    }
    return { fps, bitrateKbps, rttMs, width, height, route }
  }
}
