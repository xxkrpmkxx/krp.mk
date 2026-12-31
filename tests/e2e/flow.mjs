// The acceptance criteria for the first version, done the way a person would do them.
import assert from 'node:assert/strict'
import { AsyncLocalStorage } from 'node:async_hooks'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'

const require = createRequire(new URL('../../apps/web/', import.meta.url))
const { chromium } = require('playwright-core')
const url = process.env.KRPMK_URL
const executablePath = [process.env.CHROME, '/usr/bin/google-chrome-stable', '/usr/bin/chromium'].find((p) => p && existsSync(p))
const browser = await chromium.launch({ executablePath, args: ['--mute-audio', '--ignore-gpu-blocklist', ...(process.env.CI ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : ['--use-angle=gl'])] })
// A shared machine draws the globe without a graphics card, so it gets one window at a time, coarser pixels and more time.
const slow = Boolean(process.env.CI)
const problems = []
const outside = new Set()
const windows = new AsyncLocalStorage() // what each step has opened, to close when it's done

async function open(hash = '', size = { width: 1360, height: 850 }) {
  const context = await browser.newContext({ viewport: size, ...(slow && { deviceScaleFactor: 0.5 }) })
  windows.getStore().push(context)
  const page = await context.newPage()
  page.setDefaultTimeout(slow ? 45_000 : 12_000)
  page.on('pageerror', (e) => problems.push(e.stack))
  page.on('console', (m) => m.type() === 'error' && !/example\.org|ERR_/.test(m.text()) && problems.push(m.text()))
  page.on('request', (r) => /^https?:/.test(r.url()) && !r.url().startsWith(url) && outside.add(r.url()))
  // The server would ask the real services for these, so they are made up here.
  await page.route('**/api/places/search?*', (r) => r.fulfill({ json: [{ id: 'demoville-1', name: 'Demoville', region: 'Nowhere', country: 'SE', country_name: 'Sweden', population: 1234, lat: 59, lon: 18, timezone: 'Europe/Stockholm' }] }))
  await page.route('**/api/places', (r) => (r.request().method() === 'POST' ? r.fulfill({ json: { id: 'demoville-1' } }) : r.continue()))
  await page.route('**/api/places/demoville-1/sky', (r) => r.fulfill({ json: { at: new Date().toISOString(), weather: { temperature: 3.4, code: 3, wind: 2, gusts: 3, day: false, timezone: 'Europe/Stockholm' }, planes: [{ flight: 'DEMO1', type: 'A320', lat: 59.1, lon: 18, track: 90, height: 3000, ground: false, speed: 700, military: false, emergency: false, km: 11 }], trains: [{ number: '4711', kind: 'DEMO train', to: 'Demotown', lat: 59.1, lon: 18.05, course: 10, speed: 140, at: '2026-01-02T00:00:00Z', km: 9 }], ships: [{ id: 1, name: 'DEMO FERRY', type: 'Passenger ship', lat: 59.05, lon: 18.1, course: 45, knots: 12, to: 'DEMOPORT', at: null, km: 8 }] } }))
  await page.route('**/api/live/*', (r) => r.fulfill({ json: r.request().url().endsWith('/plane') ? [{ id: 'live:plane:demo', kind: 'plane', title: 'DEMO FLIGHT', lat: 50, lon: 10, precision: 'exact', country: null, time: null, size: 1, category: 'military', course: 90 }] : [] }))
  await page.route('**/api/entity/live*', (r) => r.fulfill({ json: { id: 'live:plane:demo', kind: 'plane', title: 'DEMO FLIGHT', summary: 'DEMO', status: 'observed', country: 'DE', country_name: 'Germany', lat: 50, lon: 10, source: 'live-plane', source_name: 'DEMO', url: null, precision: 'exact', event_time: null, published: null, fetched: '2026-01-02T00:00:00Z', updated: '2026-01-02T00:00:00Z', confidence: null, classification: 'public', data: { facts: [['Speed', '500 km/h']] }, why: 'DEMO', how: 'DEMO', score: 0, provenance: [], revisions: [], saved_in: [] } }))
  await page.route('**/api/related/live*', (r) => r.fulfill({ json: [] }))
  await page.route('**/api/places/demoville-1/camera/*', (r) => r.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90"><rect width="80" height="90" fill="#345"/><rect x="80" width="80" height="90" fill="#a62"/></svg>' }))
  await page.goto(`${url}/${hash}`)
  await page.locator('.statusline.warn').waitFor()
  return page
}

const steps = {
  async 'explore the Earth, and open a country by clicking it'() {
    const p = await open()
    await p.waitForFunction(() => window.krpmkGlobe?.widget.scene.globe.tilesLoaded)
    await p.evaluate(() => window.krpmkGlobe.fly({ lat: 64, lon: 16.5, height: 2_500_000 }, 0))
    await p.waitForTimeout(500)
    const box = await p.locator('.globe-canvas').boundingBox()
    await p.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    await p.getByRole('heading', { name: /Sweden/ }).waitFor()
    await p.getByText('small, hand-picked archive').waitFor()
  },
  async 'choose a satellite and see where the facts come from'() {
    const p = await open('#/space')
    await p.keyboard.press('Control+k')
    await p.getByRole('combobox').fill('339999')
    await p.getByRole('option', { name: /DEMO BIG NUMBER/ }).waitFor()
    await p.keyboard.press('Enter')
    await p.getByRole('heading', { name: 'DEMO BIG NUMBER' }).waitFor()
    await p.getByText('Calculated position now').waitFor()
    await p.getByText('It is not telemetry from the satellite').waitFor()
    await p.getByText('CC BY-SA 4.0').first().waitFor()
    // Its place on screen is where the text says it is.
    const gap = await p.evaluate(() => new Promise((done) => { window.krpmkGlobe.onTracked = (place) => done(place && place.height) }))
    assert.ok(gap > 500 && gap < 1100, `height ${gap}`)
    await p.getByRole('button', { name: 'Set your place' }).click()
    await p.getByLabel('Latitude').fill('59.3')
    await p.getByLabel('Longitude').fill('18.1')
    await p.getByRole('button', { name: 'Save place' }).click()
    await p.locator('.passes tbody tr').first().waitFor()
  },
  async 'follow a thread without losing the place'() {
    const p = await open('#/cyber')
    await p.getByText('DEMO warning about DemoCorp').click()
    await p.getByRole('link', { name: 'Original' }).waitFor()
    assert.equal(await p.getByRole('link', { name: 'Original' }).getAttribute('href'), 'https://example.org/1')
    await p.locator('.thread .row').filter({ hasText: 'CVE-2010-0001' }).first().click()
    await p.getByRole('heading', { name: /CVE-2010-0001/ }).waitFor()
    await p.locator('.thread .row').filter({ hasText: 'CVE-2026-100001' }).first().click()
    await p.getByRole('heading', { name: /CVE-2026-100001/ }).waitFor()
    await p.locator('.trail button').nth(2).waitFor()
    await p.locator('.trail button').first().click()
    await p.getByRole('heading', { name: /DEMO warning/ }).waitFor()
    assert.equal(await p.getByRole('heading', { name: 'Cyber intelligence' }).count(), 1)
    await p.goBack()
    await p.getByRole('heading', { name: /CVE-2026-100001/ }).waitFor()
  },
  async 'find a radio station, which stays silent until asked'() {
    const p = await open('#/radio')
    await p.getByLabel('Search stations').fill('jazz')
    await p.getByRole('button', { name: 'Listen to DEMO Radio' }).waitFor()
    assert.equal(await p.locator('audio').count(), 0)
    await p.getByRole('button', { name: 'Listen to DEMO Radio' }).click()
    await p.locator('.player').waitFor()
    // Going elsewhere keeps the radio on.
    await p.getByRole('button', { name: 'Discover' }).click()
    assert.equal(await p.locator('.player').count(), 1)
    await p.getByRole('button', { name: 'Stop and close' }).click()
    assert.equal(await p.locator('audio').count(), 0)
  },
  async 'add a feed from a file, see it, and remove it again'() {
    const p = await open('#/sources')
    await p.getByText('Showing older data').or(p.getByText('Not working')).first().waitFor()
    await p.getByRole('button', { name: 'Add source' }).first().click()
    const d = p.getByRole('dialog', { name: 'Add source' })
    await d.getByRole('button', { name: 'From a file' }).click()
    const feed = '<rss version="2.0"><channel><title>My DEMO</title><item><title>DEMO from my own feed</title><link>https://example.org/own</link><pubDate>Tue, 29 Dec 2026 10:00:00 +0000</pubDate></item></channel></rss>'
    await d.locator('input[type=file]').setInputFiles({ name: 'mine.xml', mimeType: 'text/xml', buffer: Buffer.from(feed) })
    await d.getByRole('button', { name: 'Test and preview' }).click()
    await d.getByText('DEMO from my own feed').waitFor()
    await d.getByRole('button', { name: 'Add source' }).click()
    await p.locator('.source').filter({ hasText: 'mine' }).first().waitFor()
    await p.keyboard.press('1')
    await p.getByRole('button', { name: 'Yours' }).click()
    await p.getByText('DEMO from my own feed').click()
    await p.locator('.detail').getByText('private').first().waitFor()
    await p.keyboard.press('0')
    await p.locator('.source').filter({ hasText: 'mine' }).first().locator('summary').click()
    await p.getByRole('button', { name: 'Remove' }).click()
    await p.getByRole('dialog').getByRole('button', { name: 'Remove' }).click()
    await p.getByText('No sources of your own yet').waitFor()
  },
  async 'zap from channel to channel'() {
    const p = await open('#/world')
    const channel = (n) => ({ id: `demo${n}`, kind: 'page', title: `DEMO channel ${n}`, text: 'Made up.', themes: ['spooky'], place: 'Nowhere', when: '1997', page: 'https://example.org/', credit: 'DEMO', license: '' })
    await p.route('**/api/zap', (r) => r.fulfill({ json: [channel(1), channel(2)] }))
    await p.route('**/api/signals', (r) => r.fulfill({ json: [] }))
    await p.getByRole('button', { name: 'Zap', exact: true }).click()
    assert.equal(await p.locator('.zap-stage iframe, .zap-stage audio').count(), 0) // nothing starts by itself
    await p.getByRole('button', { name: 'Start zapping' }).click()
    const title = () => p.locator('.zap-bar h2').textContent()
    const first = await title()
    await p.keyboard.press('ArrowRight')
    assert.notEqual(await title(), first)
    await p.keyboard.press('ArrowLeft')
    assert.equal(await title(), first)
    await p.getByRole('button', { name: 'Poles' }).click()
  },
  async 'see what moves, and be told what a layer needs'() {
    const p = await open('#/world?sel=live:plane:demo')
    await p.getByRole('heading', { name: 'DEMO FLIGHT' }).waitFor()
    await p.getByText('500 km/h').waitFor()
    assert.equal(await p.getByRole('button', { name: 'Save', exact: true }).count(), 0)
    await p.locator('.map-chips').getByRole('button', { name: 'Fires' }).click()
    await p.getByText('Fires need a free key of your own.').waitFor()
  },
  async 'watch a town, and see what is said about it'() {
    const p = await open('#/places')
    await p.getByLabel('Town or city').fill('demo')
    await p.locator('.town-search').getByRole('button', { name: /Demoville/ }).click()
    await p.getByRole('heading', { name: 'Demoville', exact: true }).waitFor()
    await p.getByText('DEMO police report').waitFor()
    await p.getByText('DEMO1').first().waitFor()
    await p.locator('.cam-big img').waitFor()
    await p.getByText('DEMO train · 4711 · 140 km/h').waitFor()
    await p.getByText('Passenger ship · 12 knots · to DEMOPORT').waitFor()
    assert.equal(await p.getByText('DEMO holiday picture').count(), 0) // talk about nothing stays out of the way
    await p.getByRole('button', { name: 'Talk' }).click()
    await p.getByText('DEMO holiday picture').waitFor()
    assert.equal(await p.locator('.report-item .trust.talk').count(), 2)
    assert.equal(await p.locator('.report-item img, .report-item b b').count(), 0) // what others write is text and nothing else
    await p.locator('.town-head').getByRole('button', { name: /sources/ }).click()
    await p.getByRole('dialog').getByText('Needs a key of your own').first().waitFor()
    await p.getByLabel('Word to be told about').fill('Demostreet')
    await p.getByRole('dialog').getByRole('button', { name: 'Add', exact: true }).click()
    await p.getByRole('button', { name: 'Remove Demostreet' }).waitFor()
  },
  async 'scan a band, stop at what is there, and let go of the receiver'() {
    const p = await open('#/scan')
    const said = []
    let closed = false
    await p.routeWebSocket(/api\/scanner/, (ws) => {
      let view = { low: 5850, high: 6250 }
      const line = () => {
        const b = Buffer.alloc(12 + 1024, 145)
        b.write('W')
        b.writeFloatLE(5815.6, 4)
        b.writeFloatLE(468.75, 8)
        for (const [khz, v] of [[5900, 190], [6070, 210]]) b[12 + Math.round(((khz - 5815.6) / 468.75) * 1024 - 0.5)] = v
        if (view.low === 5850) ws.send(b)
      }
      const timer = setInterval(line, 60)
      ws.onMessage((m) => { const o = JSON.parse(m); said.push(o); if (o.address) ws.send(JSON.stringify({ type: 'connected', name: 'DEMO' })); if (o.low) view = o })
      ws.onClose(() => { closed = true; clearInterval(timer) })
    })
    assert.equal(said.length, 0) // no antenna is taken before somebody asks
    await p.getByRole('button', { name: 'World radio 49 m' }).click()
    await p.locator('.scan-list button').nth(1).waitFor()
    assert.deepEqual((await p.locator('.scan-list b').allTextContents()).map((t) => t.replace(/\D/g, '')), ['5900', '6070'])
    await p.locator('.dial').filter({ hasText: '5 900' }).waitFor()
    await p.keyboard.press('ArrowRight')
    await p.locator('.dial').filter({ hasText: '6 070' }).waitFor()
    assert.ok(said.some((o) => o.hz === 6_070_000 && o.mode === 'am'))
    await p.getByRole('button', { name: 'Lab' }).click()
    await p.waitForTimeout(300)
    assert.ok(closed)
  },
  async 'a live signal opens tuned, in a box that can do no harm'() {
    const p = await open('#/world')
    await p.route(/ewi\.utwente\.nl/, (r) => r.fulfill({ contentType: 'text/html', body: '<p>DEMO receiver</p>' }))
    await p.evaluate(() => { location.hash = '#/radio?sel=signal:the-buzzer' })
    await p.getByRole('button', { name: 'Listen live', exact: true }).first().click()
    const frame = p.locator('.dock iframe')
    assert.match(await frame.getAttribute('src'), /tune=4625usb$/)
    assert.ok(!/top-navigation/.test(await frame.getAttribute('sandbox')))
    await p.getByRole('button', { name: 'Stop the receiver' }).click()
    assert.equal(await frame.count(), 0)
  },
  async 'discover, save and find it again'() {
    const p = await open('#/discover')
    await p.locator('.card').nth(8).waitFor()
    await p.getByRole('button', { name: 'Surprise me' }).click()
    const name = await p.locator('.detail h2').textContent()
    await p.getByRole('button', { name: 'Save', exact: true }).click()
    await p.getByPlaceholder('New collection').fill('Finds')
    await p.locator('.save').getByRole('button', { name: 'Create' }).click()
    await p.getByRole('button', { name: 'Saved' }).waitFor()
    await p.getByRole('button', { name: 'Close details' }).click()
    await p.getByRole('button', { name: 'Collections' }).click()
    await p.getByRole('button', { name: /^Finds/ }).click()
    await p.locator('.card h3').filter({ hasText: name }).waitFor()
  },
  async 'time runs, stops and comes back'() {
    const p = await open('#/world')
    await p.keyboard.press('t')
    await p.locator('.timeline').waitFor()
    await p.getByRole('button', { name: '1 h/s' }).click()
    await p.waitForTimeout(1500)
    await p.getByText('Forecast').waitFor()
    await p.keyboard.press('n')
    await p.locator('.state.live').waitFor()
    await p.locator('.track').click({ position: { x: 20, y: 10 } })
    await p.locator('.state.past').waitFor()
  },
  async 'half a screen: nothing sticks out and panels open one at a time'() {
    for (const view of ['world', 'places', 'places/demoville-1', 'zap', 'scan', 'radio', 'cyber', 'discover', 'lab', 'sources']) {
      const p = await open(`#/${view}`, { width: 700, height: 860 })
      await p.waitForTimeout(700)
      const wide = await p.evaluate(() => [...document.querySelectorAll('.page, .page-scroll, .top, .timeline')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.className))
      assert.deepEqual(wide, [], view)
      if (view === 'world') {
        assert.equal(await p.locator('.panel').count(), 0)
        await p.keyboard.press('l')
        await p.keyboard.press('f')
        assert.equal(await p.locator('.panel').count(), 1)
      }
      await p.context().close()
    }
  },
}

let failed = 0
const only = new RegExp(process.env.KRPMK_TEST_ONLY ?? '') // part of a step's name, to run just that
const queue = Object.entries(steps).filter(([name]) => only.test(name))
async function run([name, step]) {
  let timer
  const opened = []
  try {
    await Promise.race([windows.run(opened, step), new Promise((_, no) => (timer = setTimeout(() => no(new Error('took too long')), slow ? 150_000 : 45_000)))])
    console.log(`ok   ${name}`)
  } catch (e) {
    failed++
    console.log(`FAIL ${name}\n     ${String(e.message).split('\n').slice(0, 6).join('\n     ')}`)
  }
  clearTimeout(timer)
  await Promise.all(opened.map((c) => c.close().catch(() => {})))
}
await Promise.all(Array.from({ length: slow ? 1 : queue.length }, async () => { while (queue.length) await run(queue.shift()) }))
await browser.close()
// Only the radio station somebody chose may be contacted.
const strangers = [...outside].filter((u) => !u.startsWith('https://example.org/stream') && !u.includes('websdr.ewi.utwente.nl'))
if (strangers.length) { failed++; console.log('FAIL contacted', strangers) }
if (problems.length) { failed++; console.log('FAIL errors in the page\n', [...new Set(problems)].slice(0, 6).join('\n')) }
process.exit(failed ? 1 : 0)
