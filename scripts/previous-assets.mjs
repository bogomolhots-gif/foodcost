// Keep open stations on the exact code they started with. Run after vite build on
// Pages only. To update the pins for the next release, run this script with
// --pin <verified plain dist> before adding compatibility files to that dist.
import { createHash } from 'node:crypto'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const site = 'https://bogomolhots-gif.github.io/foodcost/assets/'
const manifest = new URL('./previous-assets.json', import.meta.url)
const dist = fileURLToPath(new URL('../dist/assets/', import.meta.url))
const fingerprint = bytes => createHash('sha256').update(bytes).digest('hex')
const chunk = /^(?:VenueReport|WorkForecast|MenuPeriods|StockLabels|photo-ocr|jsQR|pdf-engine|pdf\.worker\.min|tesseract-core-lstm\.wasm|worker\.min|xlsx|react-core|station-core)-[A-Za-z0-9_-]{8}\.m?js$/

function validate(pins) {
  if (!Array.isArray(pins) || !pins.length || pins.length > 64) throw new Error('Bad asset count')
  const seen = new Set()
  let total = 0
  for (const { name, size, sha256 } of pins) {
    if (typeof name !== 'string' || !chunk.test(name) || basename(name) !== name || seen.has(name) ||
        !Number.isSafeInteger(size) || size < 1 || size > 6000000 ||
        typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) throw new Error('Bad asset pin')
    seen.add(name)
    total += size
  }
  if (total > 24000000) throw new Error('Asset budget exceeded')
  return pins
}

// No HTML, initial bundles or storage snapshots. Only known split chunks.
export async function collect(dir, older) {
  const active = []
  for (const name of (await readdir(dir)).filter(n => chunk.test(n)).sort()) {
    const bytes = await readFile(join(dir, name))
    active.push({ name, size: bytes.length, sha256: fingerprint(bytes) })
  }
  for (const key of ['VenueReport-', 'WorkForecast-', 'MenuPeriods-', 'station-core-', 'react-core-']) {
    if (active.filter(p => p.name.startsWith(key)).length !== 1) throw new Error('Use a clean station build')
  }
  const names = new Set(active.map(p => p.name))
  for (const old of older) {
    if (names.has(old.name) && !active.some(p => p.name === old.name && p.sha256 === old.sha256)) {
      throw new Error('Station file name reused')
    }
  }
  const retired = older.filter(p => !names.has(p.name))
  // Most deployments change only one or two of the dynamic modules.
  return validate([...active, ...retired.slice(0, 40)])
}

async function download(pin, request) {
  const response = await request(site + pin.name, {
    redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(15000)
  })
  if (response.status !== 200 || !response.body) throw new Error('Missing published module ' + pin.name)
  const chunks = []
  let length = 0
  for await (const data of response.body) {
    length += data.byteLength
    if (length > pin.size) throw new Error('Oversized module ' + pin.name)
    chunks.push(data)
  }
  return Buffer.concat(chunks)
}

export async function keep(dir, pins, request = fetch) {
  const existing = new Set(await readdir(dir))
  const missing = []
  for (const pin of validate(pins)) {
    const present = existing.has(pin.name)
    let bytes
    if (present) {
      bytes = await readFile(join(dir, pin.name))
    } else {
      try {
        bytes = await download(pin, request)
      } catch (error) {
        if (!(error instanceof TypeError || error.name === 'TimeoutError')) throw error
        bytes = await download(pin, request)
      }
    }
    if (bytes.length !== pin.size || fingerprint(bytes) !== pin.sha256) {
      throw new Error('Mismatched module ' + pin.name)
    }
    if (!present) missing.push([pin.name, bytes])
  }
  // Validate the entire set before writing. Never replace a file from this build.
  for (const [name, bytes] of missing) await writeFile(join(dir, name), bytes, { flag: 'wx' })
  return missing.map(([name]) => name)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [mode, input] = process.argv.slice(2)
  const env = process.env
  const onPages = env.GITHUB_ACTIONS === 'true' && env.GITHUB_REPOSITORY === 'bogomolhots-gif/foodcost' &&
    env.GITHUB_REF === 'refs/heads/main'
  const pins = JSON.parse(await readFile(manifest, 'utf8'))
  if (mode === '--pin' && input) {
    const next = await collect(join(input, 'assets'), pins)
    await writeFile(manifest, JSON.stringify(next, null, 2) + '\n')
  } else if (mode === '--pages' || onPages) {
    const kept = await keep(dist, pins)
    console.log('Checked station modules', pins.length, 'retained', kept.length, kept.join(', '))
  } else if (mode) {
    throw new Error('Expected --pin <verified dist> or --pages')
  }
}
