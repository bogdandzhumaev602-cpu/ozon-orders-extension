// Значки расширения (PNG 16/32/48/128): тёмный скруглённый квадрат, три жёлтых столбика растущего графика.
// Запуск: node scripts/icons.mjs — пишет public/icons/icon-*.png. Без зависимостей: PNG собирается вручную (zlib).
import { writeFileSync, mkdirSync } from 'node:fs'
import { deflateSync } from 'node:zlib'

const BG = [28, 28, 30]
const BAR = [246, 201, 69]

function crc32(buf) {
  let c, crc = 0xffffffff
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    crc = (crc >>> 8) ^ c
  }
  return (crc ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([len, body, crc])
}

function icon(size) {
  const S = 4 // сглаживание: 4×4 подвыборки на пиксель
  const r = size * 0.22
  const bars = [
    [0.2, 0.62, 0.36],
    [0.42, 0.44, 0.58],
    [0.64, 0.24, 0.8],
  ] // [левый край, верх, правый край] в долях стороны; низ — 0.8
  const raw = Buffer.alloc(size * (size * 4 + 1))
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0
    for (let x = 0; x < size; x++) {
      let bg = 0, bar = 0
      for (let sy = 0; sy < S; sy++)
        for (let sx = 0; sx < S; sx++) {
          const px = x + (sx + 0.5) / S, py = y + (sy + 0.5) / S
          const dx = Math.max(r - px, 0, px - (size - r)), dy = Math.max(r - py, 0, py - (size - r))
          if (dx * dx + dy * dy > r * r) continue
          const u = px / size, v = py / size
          if (bars.some(([a, top, b]) => u >= a && u <= b && v >= top && v <= 0.8)) bar++
          else bg++
        }
      const total = S * S, cover = (bg + bar) / total
      const mix = bg + bar ? bar / (bg + bar) : 0
      const o = y * (size * 4 + 1) + 1 + x * 4
      for (let i = 0; i < 3; i++) raw[o + i] = Math.round(BG[i] * (1 - mix) + BAR[i] * mix)
      raw[o + 3] = Math.round(cover * 255)
    }
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

mkdirSync(new URL('../public/icons/', import.meta.url), { recursive: true })
for (const size of [16, 32, 48, 128]) writeFileSync(new URL(`../public/icons/icon-${size}.png`, import.meta.url), icon(size))
console.log('Значки записаны в public/icons')
