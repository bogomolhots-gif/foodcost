import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { keep, collect } from './previous-assets.mjs'

const pin = { name: 'VenueReport-f08kmPGa.js', size: 4, sha256: createHash('sha256').update('good').digest('hex') }
const folder = () => mkdtemp(join(tmpdir(), 'station-qa-'))
test('only missing verified code is copied, never replaced', async () => {
  const dir = await folder()
  let reads = 0
  const get = async (url, options) => {
    reads++
    assert.equal(url, 'https://bogomolhots-gif.github.io/foodcost/assets/' + pin.name)
    assert.equal(options.credentials, 'omit')
    assert.equal(options.redirect, 'error')
    return new Response('good')
  }
  assert.deepEqual(await keep(dir, [pin], get), [pin.name])
  assert.deepEqual(await keep(dir, [pin], get), [])
  assert.equal(reads, 1)
  await writeFile(join(dir, pin.name), 'live')
  await assert.rejects(keep(dir, [pin], get), /Mismatched/)
  assert.equal(await readFile(join(dir, pin.name), 'utf8'), 'live')
})
test('unverified paths and duplicate pins are rejected before network access', async () => {
  const dir = await folder()
  let reads = 0
  for (const name of ['../' + pin.name, 'index-f08kmPGa.js', 'test.html', 'foo.js', 'https://example.org/a.js', pin.name + '?x', pin.name + '\n']) {
    await assert.rejects(keep(dir, [{ ...pin, name }], () => { reads++ }), /Bad asset/)
  }
  for (const invalid of [[pin, pin], [], [{ ...pin, size: 1e9 }], [{ ...pin, sha256: 'unverified' }]]) {
    await assert.rejects(keep(dir, invalid, () => { reads++ }), /Bad asset/)
  }
  assert.equal(reads, 0)
})
test('partial downloads, wrong bytes, network and HTTP errors leave no retired files', async () => {
  const dir = await folder()
  const other = { ...pin, name: 'jsQR-f08kmPGa.js' }
  for (const broken of ['bad', 'incorrect', 'oops', 404, 503, null]) {
    const get = async url => {
      if (url.endsWith(pin.name)) return new Response('good')
      if (!broken) throw new Error('offline')
      return Number.isInteger(broken) ? new Response('good', { status: broken }) : new Response(broken)
    }
    await assert.rejects(keep(dir, [pin, other], get))
    assert.deepEqual(await readdir(dir), [])
  }
})
test('retention has a fixed upper bound and never includes HTML or the initial script', async () => {
  const dir = await folder()
  await assert.rejects(collect(dir, []), /clean station/)
  for (const name of ['index.html', 'index-f08kmPGa.js', 'file.csv', ...['WorkForecast','MenuPeriods','VenueReport','react-core','station-core'].map(n => n+'-f08kmPGa.js')]) {
    await writeFile(join(dir, name), 'good')
  }
  const past = Array.from({length: 50}, (_, i) => ({...pin, name: 'jsQR-'+String(i).padStart(8, '0')+'.js'}))
  const next = await collect(dir, [pin, ...past])
  assert.equal(next.length, 45)
  assert.deepEqual(next.slice(5), past.slice(0, 40))
  assert.ok(next.every(p => p.sha256 === pin.sha256 && !p.name.startsWith('index')))
})

test('one interrupted transfer may recover without trusting changed content', async () => {
  const dir = await folder()
  let attempts = 0
  const get = async () => {
    if (++attempts === 1) throw new TypeError('network')
    return new Response('good')
  }
  assert.deepEqual(await keep(dir, [pin], get), [pin.name])
  assert.equal(attempts, 2)
  let blocked = 0
  await assert.rejects(keep(await folder(), [pin], async () => {
    blocked++
    throw new TypeError('network')
  }), /network/)
  assert.equal(blocked, 2)
})
