#!/usr/bin/env node
/**
 * Genera los iconos de RemotoZAS sin dependencias externas:
 *
 *   build/icon.ico       instalador y ejecutable (16…256 px, PNG dentro de ICO)
 *   build/icon.png       512 px (electron-builder)
 *   resources/icon.png   256 px (ventana y bandeja del sistema en tiempo de ejecución)
 *
 * Dibujo: cuadrado redondeado con degradado rojo y un monitor blanco con un puntero.
 * Uso: node scripts/make-icon.mjs
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateSync } from 'node:zlib'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

// ----------------------------------------------------------------- formas (0..1)

function roundRect(x, y, x0, y0, x1, y1, r) {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false
  const cx = Math.min(Math.max(x, x0 + r), x1 - r)
  const cy = Math.min(Math.max(y, y0 + r), y1 - r)
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r
}

function inPolygon(x, y, pts) {
  let inside = false
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i]
    const [xj, yj] = pts[j]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

const POINTER = [
  [0.43, 0.345],
  [0.43, 0.555],
  [0.477, 0.51],
  [0.512, 0.585],
  [0.545, 0.57],
  [0.51, 0.495],
  [0.575, 0.49]
]

/** Devuelve [r,g,b,a] (0..1) del punto, o null si es transparente. */
function shade(x, y) {
  if (!roundRect(x, y, 0.03, 0.03, 0.97, 0.97, 0.21)) return null
  // Degradado vertical brand-400 → brand-700.
  const t = y
  const bg = [0xf4 + (0xb6 - 0xf4) * t, 0x70 + (0x24 - 0x70) * t, 0x6a + (0x1c - 0x6a) * t].map((v) => v / 255)

  const white = [1, 1, 1]
  const inFrame = roundRect(x, y, 0.18, 0.22, 0.82, 0.67, 0.06)
  const inScreen = roundRect(x, y, 0.245, 0.285, 0.755, 0.605, 0.02)
  if (inFrame && !inScreen) return [...white, 1]
  if (inScreen) return inPolygon(x, y, POINTER) ? [...white, 1] : [...bg.map((v) => v * 0.78), 1]
  if (x >= 0.455 && x <= 0.545 && y >= 0.66 && y <= 0.75) return [...white, 1]
  if (roundRect(x, y, 0.32, 0.735, 0.68, 0.8, 0.03)) return [...white, 1]
  return [...bg, 1]
}

/** Rasteriza con supermuestreo 4×4 (bordes suavizados). */
function render(size) {
  const ss = 4
  const data = Buffer.alloc(size * size * 4)
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0
      let g = 0
      let b = 0
      let a = 0
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const c = shade((px + (sx + 0.5) / ss) / size, (py + (sy + 0.5) / ss) / size)
          if (!c) continue
          r += c[0] * c[3]
          g += c[1] * c[3]
          b += c[2] * c[3]
          a += c[3]
        }
      }
      const i = (py * size + px) * 4
      const n = ss * ss
      data[i] = a ? Math.round((r / a) * 255) : 0
      data[i + 1] = a ? Math.round((g / a) * 255) : 0
      data[i + 2] = a ? Math.round((b / a) * 255) : 0
      data[i + 3] = Math.round((a / n) * 255)
    }
  }
  return data
}

// ------------------------------------------------------------------ PNG / ICO

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})

function crc32(buf) {
  let c = 0xffffffff
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([len, body, crc])
}

function encodePng(size, rgba) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8 // bits por canal
  ihdr[9] = 6 // RGBA
  const raw = Buffer.alloc(size * (size * 4 + 1))
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0 // filtro "None"
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4)
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ])
}

function encodeIco(images) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2) // icono
  header.writeUInt16LE(images.length, 4)
  const entries = []
  let offset = 6 + 16 * images.length
  for (const { size, png } of images) {
    const e = Buffer.alloc(16)
    e[0] = size >= 256 ? 0 : size
    e[1] = size >= 256 ? 0 : size
    e.writeUInt16LE(1, 4) // planos
    e.writeUInt16LE(32, 6) // bits por píxel
    e.writeUInt32LE(png.length, 8)
    e.writeUInt32LE(offset, 12)
    offset += png.length
    entries.push(e)
  }
  return Buffer.concat([header, ...entries, ...images.map((i) => i.png)])
}

// --------------------------------------------------------------------- salida

const png = (size) => encodePng(size, render(size))
const out = (rel, data) => {
  const path = join(ROOT, rel)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, data)
  console.log(`  ${rel} (${data.length} bytes)`)
}

out('build/icon.ico', encodeIco([16, 24, 32, 48, 64, 128, 256].map((size) => ({ size, png: png(size) }))))
out('build/icon.png', png(512))
out('resources/icon.png', png(256))
