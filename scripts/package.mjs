// После сборки: версия манифеста = версия package.json, проверка состава dist/ и zip для Chrome Web Store в release/.
// Папка dist/ — для «Загрузить распакованное расширение». Zip собирается без внешних программ (пути с «/», как требует
// магазин расширений; PowerShell Compress-Archive кладёт «\»).
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateRawSync } from 'node:zlib'

const root = fileURLToPath(new URL('..', import.meta.url))
const dist = join(root, 'dist')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const manifestPath = join(dist, 'manifest.json')
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
manifest.version = pkg.version
writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)

for (const need of ['manifest.json', 'sw.js', 'app.html', 'icons/icon-128.png']) {
  try {
    statSync(join(dist, need))
  } catch {
    console.error(`В сборке нет ${need}`)
    process.exit(1)
  }
}

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })
}

const table = new Uint32Array(256).map((_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
const crc32 = (buf) => {
  let crc = 0xffffffff
  for (const b of buf) crc = table[(crc ^ b) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

const files = walk(dist).sort()
const locals = []
const centrals = []
let offset = 0
for (const path of files) {
  const name = Buffer.from(relative(dist, path).split('\\').join('/'), 'utf8')
  const data = readFileSync(path)
  const packed = deflateRawSync(data, { level: 9 })
  const crc = crc32(data)
  const local = Buffer.alloc(30)
  local.writeUInt32LE(0x04034b50, 0)
  local.writeUInt16LE(20, 4)
  local.writeUInt16LE(0x0800, 6) // имена в UTF-8
  local.writeUInt16LE(8, 8) // deflate
  local.writeUInt32LE(crc, 14)
  local.writeUInt32LE(packed.length, 18)
  local.writeUInt32LE(data.length, 22)
  local.writeUInt16LE(name.length, 26)
  const central = Buffer.alloc(46)
  central.writeUInt32LE(0x02014b50, 0)
  central.writeUInt16LE(20, 4)
  central.writeUInt16LE(20, 6)
  central.writeUInt16LE(0x0800, 8)
  central.writeUInt16LE(8, 10)
  central.writeUInt32LE(crc, 16)
  central.writeUInt32LE(packed.length, 20)
  central.writeUInt32LE(data.length, 24)
  central.writeUInt16LE(name.length, 28)
  central.writeUInt32LE(offset, 42)
  locals.push(local, name, packed)
  centrals.push(central, name)
  offset += local.length + name.length + packed.length
}
const centralSize = centrals.reduce((n, b) => n + b.length, 0)
const end = Buffer.alloc(22)
end.writeUInt32LE(0x06054b50, 0)
end.writeUInt16LE(files.length, 8)
end.writeUInt16LE(files.length, 10)
end.writeUInt32LE(centralSize, 12)
end.writeUInt32LE(offset, 16)
const zip = Buffer.concat([...locals, ...centrals, end])
mkdirSync(join(root, 'release'), { recursive: true })
const out = join(root, 'release', `ozon-orders-extension-${pkg.version}.zip`)
writeFileSync(out, zip)
// тот же архив без версии в имени: на него ведёт постоянная ссылка «скачать последнюю версию» в README
writeFileSync(join(root, 'release', 'ozon-orders-extension.zip'), zip)
console.log(`Готово: dist/ (распакованное) и ${relative(root, out)} — ${files.length} файлов, ${(zip.length / 1024).toFixed(0)} КБ, sha256 ${createHash('sha256').update(zip).digest('hex').slice(0, 16)}…`)
