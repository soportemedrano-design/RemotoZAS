/**
 * Servidores ICE. En una LAN basta con candidatos "host"; para conexiones a
 * través de Internet hace falta STUN y, tras NAT simétricos, un servidor TURN.
 */
export const ICE_SERVERS: RTCIceServer[] = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }
]

/** DataChannel negociado de antemano (mismo id en ambos extremos, sin evento ondatachannel). */
export const INPUT_CHANNEL_LABEL = 'input'
export const INPUT_CHANNEL_ID = 0

export const CAPTURE_CONSTRAINTS: DisplayMediaStreamOptions = {
  audio: false,
  video: {
    frameRate: { ideal: 30, max: 60 }
  }
}
