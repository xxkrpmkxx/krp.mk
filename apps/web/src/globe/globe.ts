// The Earth and what circles it. React tells it what to show; it reports what is clicked.
import {
  BillboardCollection, Cartesian2, Cartesian3, CesiumWidget, Color, Credit, DirectionalLight, EasingFunction, GeographicTilingScheme, HorizontalOrigin, ImageryLayer, Ion, JulianDate,
  LabelCollection, LabelStyle, Material, Math as CesiumMath, NearFarScalar, type Billboard, type PointPrimitive, PointPrimitiveCollection, PolylineCollection, SceneMode, SceneTransforms,
  ScreenSpaceEventHandler, ScreenSpaceEventType, SunLight, UrlTemplateImageryProvider, VerticalOrigin,
} from 'cesium'
import { clock, DAY } from '../lib/clock'
import { fixed, place, record, ring, type ElementRow, type Place } from '../lib/orbit'
import type { Category, Layer, MapStyle } from '../lib/store'
import type { LayerItem } from '../lib/types'
import { countryAt, type Country } from './countries'
import { CATEGORY, LAYER } from './palette'
import { drawnMap, LOOKS } from './tiles'

Ion.defaultAccessToken = ''

const GIBS = 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best'
export const imageryDate = () => new Date(Date.now() - 1.5 * DAY).toISOString().slice(0, 10)

export interface Hover { x: number; y: number; id: string; title: string; kind: string }
export interface View3D { lat: number; lon: number; height: number }

type Marked = { billboard: Billboard; item: LayerItem; kind: Layer }

export class Globe {
  readonly widget: CesiumWidget
  onSelect: (id: string | null) => void = () => {}
  onHover: (hover: Hover | null) => void = () => {}
  onMoved: (view: View3D) => void = () => {}
  onTracked: (place: Place | null) => void = () => {}

  private countries: Country[] = []
  private worker = new Worker(new URL('./orbit.worker.ts', import.meta.url), { type: 'module' })
  private busy = false
  private spare: Float32Array | undefined
  private rows: ElementRow[] = []
  private indexOf = new Map<number, number>()
  private points = new PointPrimitiveCollection()
  private satellites: PointPrimitive[] = []
  private wanted: (row: ElementRow) => boolean = () => false
  private marks = new Map<Layer, { bills: BillboardCollection; all: Marked[] }>()
  private labels = new LabelCollection()
  private lines = new PolylineCollection()
  private outline = new PolylineCollection()
  private halo: Billboard
  private overlay = new BillboardCollection()
  private nameTag = new LabelCollection()
  private selected: string | null = null
  private selectedAt: Cartesian3 | null = null
  private raf = 0
  private timer = 0
  private lastWork = 0
  private lastRing = 0
  private paused = false
  private handler: ScreenSpaceEventHandler
  private stopClock: () => void
  private imagery: ImageryLayer | null = null

  constructor(container: HTMLElement, credits: HTMLElement) {
    this.widget = new CesiumWidget(container, {
      baseLayer: false, requestRenderMode: true, maximumRenderTimeChange: Infinity, creditContainer: credits, showRenderLoopErrors: false,
      contextOptions: { webgl: { powerPreference: 'low-power' } }, msaaSamples: 2,
    })
    const { scene } = this.widget
    this.widget.useBrowserRecommendedResolution = false
    this.widget.resolutionScale = Math.min(1, 1.5 / devicePixelRatio)
    scene.globe.baseColor = Color.fromCssColorString('#0a1826')
    scene.backgroundColor = Color.fromCssColorString('#04070b')
    scene.globe.showGroundAtmosphere = true
    scene.globe.maximumScreenSpaceError = 1.6
    scene.globe.atmosphereLightIntensity = 7
    scene.fog.enabled = false
    if (scene.moon) scene.moon.show = false
    if (scene.skyAtmosphere) {
      scene.skyAtmosphere.hueShift = 0.02
      scene.skyAtmosphere.saturationShift = -0.1
      scene.skyAtmosphere.brightnessShift = -0.12
    }
    scene.screenSpaceCameraController.minimumZoomDistance = 60_000
    scene.screenSpaceCameraController.maximumZoomDistance = 250_000_000
    // Cesium tilts with a middle button many laptops lack; Ctrl and drag stays as well.
    scene.primitives.add(this.outline)
    scene.primitives.add(this.lines)
    scene.primitives.add(this.points)
    scene.primitives.add(this.labels)
    for (const kind of Object.keys(LAYER) as Layer[]) {
      if (kind === 'satellite') continue
      const bills = scene.primitives.add(new BillboardCollection({ scene })) as BillboardCollection
      this.marks.set(kind, { bills, all: [] })
    }
    scene.primitives.add(this.overlay)
    scene.primitives.add(this.nameTag)
    this.halo = this.overlay.add({ image: haloImage(), position: Cartesian3.ZERO, show: false, scale: 0.5 })
    this.home(0)

    this.worker.onmessage = (event: MessageEvent<{ positions: Float32Array }>) => {
      this.busy = false
      this.moveSatellites(event.data.positions)
      this.spare = event.data.positions
    }
    this.handler = new ScreenSpaceEventHandler(scene.canvas)
    this.handler.setInputAction((e: { position: Cartesian2 }) => this.click(e.position), ScreenSpaceEventType.LEFT_CLICK)
    let last = 0
    this.handler.setInputAction((e: { endPosition: Cartesian2 }) => {
      if (performance.now() - last < 70) return
      last = performance.now()
      this.hover(e.endPosition)
    }, ScreenSpaceEventType.MOUSE_MOVE)
    scene.canvas.addEventListener('mouseleave', () => this.onHover(null))
    scene.camera.percentageChanged = 0.01
    scene.camera.changed.addEventListener(() => this.moved())
    scene.camera.moveEnd.addEventListener(() => this.moved())
    this.stopClock = clock.subscribe(() => this.wake())
    document.addEventListener('visibilitychange', this.wake)
    this.wake()
  }

  destroy() {
    cancelAnimationFrame(this.raf)
    clearTimeout(this.timer)
    this.paused = true
    document.removeEventListener('visibilitychange', this.wake)
    this.stopClock()
    this.worker.terminate()
    this.handler.destroy()
    this.widget.destroy()
  }

  // Time

  /** Covered by another view, or in the background, it does no work at all. */
  pause(paused: boolean) {
    this.paused = paused
    this.widget.useDefaultRenderLoop = !paused
    this.wake()
  }

  private wake = () => {
    cancelAnimationFrame(this.raf)
    clearTimeout(this.timer)
    this.lastWork = 0
    if (!this.paused && !document.hidden) this.raf = requestAnimationFrame(this.tick)
  }

  private tick = () => {
    if (this.widget.isDestroyed()) return
    clock.clamp()
    const now = performance.now()
    // In real time once a second is enough. Played faster, up to 25 times a second.
    if (now - this.lastWork >= (clock.rate > 1 ? 40 : 1000)) {
      this.lastWork = now
      this.step()
    }
    if (clock.rate > 1) this.raf = requestAnimationFrame(this.tick)
    else if (clock.rate === 1) this.timer = window.setTimeout(() => (this.raf = requestAnimationFrame(this.tick)), 1000)
  }

  private step() {
    const time = clock.now()
    this.widget.clock.currentTime = JulianDate.fromDate(new Date(time))
    this.filterByTime(time)
    if (this.rows.length && !this.busy) {
      this.busy = true
      const reuse = this.spare
      this.spare = undefined
      this.worker.postMessage({ time, reuse }, reuse ? [reuse.buffer] : [])
    }
    this.drawSelected(time)
    this.widget.scene.requestRender()
  }

  // The map

  setCountries(countries: Country[]) {
    this.countries = countries
    for (const c of [...countries].sort((a, b) => a.rank - b.rank)) {
      if (c.rank > 5) continue
      const major = c.rank <= 2
      this.labels.add({
        text: c.short.toUpperCase(), position: Cartesian3.fromDegrees(c.label[0], c.label[1], 12_000), font: `${major ? 600 : 500} 22px "IBM Plex Sans Condensed"`,
        scale: major ? 0.52 : 0.46, fillColor: Color.fromCssColorString('#eaf3f5').withAlpha(major ? 0.82 : 0.66), outlineColor: Color.fromCssColorString('#04090d'), outlineWidth: 5,
        style: LabelStyle.FILL_AND_OUTLINE, horizontalOrigin: HorizontalOrigin.CENTER, verticalOrigin: VerticalOrigin.CENTER,
        translucencyByDistance: major ? new NearFarScalar(2.4e7, 1, 4e7, 0) : c.rank <= 3 ? new NearFarScalar(9e6, 1, 1.4e7, 0) : new NearFarScalar(3e6, 1, 5e6, 0),
      })
    }
    this.widget.scene.requestRender()
  }

  setStyle(style: MapStyle, labels: boolean, lighting: boolean, effects: boolean) {
    const { scene } = this.widget
    this.labels.show = labels
    scene.globe.enableLighting = lighting
    // A drawn map needs its night side readable; a photograph can go darker.
    scene.light = lighting ? new SunLight({ intensity: style === 'tactical' ? 2.6 : style === 'earth' ? 2.3 : 2 }) : new DirectionalLight({ direction: new Cartesian3(1, 0, 0) })
    scene.globe.lambertDiffuseMultiplier = 0.9
    if (this.night) this.night.show = lighting
    if (scene.skyBox) scene.skyBox.show = effects
    if (scene.skyAtmosphere) scene.skyAtmosphere.show = true
    if (style === this.currentStyle || !this.countries.length) return void scene.requestRender()
    this.currentStyle = style
    if (this.imagery) scene.imageryLayers.removeAll()
    const drawn = (look: keyof typeof LOOKS) => new ImageryLayer(drawnMap(this.countries, LOOKS[look]), {})
    const nasa = (url: string, level: number, options: ConstructorParameters<typeof ImageryLayer>[1] = {}) =>
      new ImageryLayer(new UrlTemplateImageryProvider({ url: `${GIBS}/${url}`, maximumLevel: level, credit: new Credit('Imagery: NASA GIBS / Worldview, ESDIS') }), options)
    this.night = null
    if (style === 'earth') {
      // NASA's Blue Marble and the lights of the cities at night, both part of the app.
      const own = (name: string, level: number, options: ConstructorParameters<typeof ImageryLayer>[1]) =>
        new ImageryLayer(new UrlTemplateImageryProvider({ url: `/earth/${name}/{z}/{x}_{y}.jpg`, tilingScheme: new GeographicTilingScheme(), tileWidth: 512, tileHeight: 512, maximumLevel: level, credit: new Credit('Earth: NASA Blue Marble and Black Marble') }), options)
      this.imagery = own('day', 3, { brightness: 0.86, saturation: 0.82, contrast: 1.12, gamma: 1.08 })
      scene.imageryLayers.add(this.imagery)
      this.night = own('night', 2, { dayAlpha: 0, nightAlpha: 1, brightness: 1.75, contrast: 1.12, saturation: 0.75, gamma: 1.15 })
      this.night.show = lighting
      scene.imageryLayers.add(this.night)
      scene.imageryLayers.add(new ImageryLayer(drawnMap(this.countries, LOOKS.borders), {}))
      return void scene.requestRender()
    } else if (style === 'satellite') this.imagery = nasa(`VIIRS_NOAA20_CorrectedReflectance_TrueColor/default/${imageryDate()}/GoogleMapsCompatible_Level9/{z}/{y}/{x}.jpg`, 9)
    else this.imagery = drawn(style)
    scene.imageryLayers.add(this.imagery)
    scene.requestRender()
  }
  private currentStyle: MapStyle | null = null
  private night: ImageryLayer | null = null

  setFlat(flat: boolean) {
    const { scene } = this.widget
    const is = scene.mode === SceneMode.SCENE2D
    if (flat === is) return
    setTimeout(() => this.widget.isDestroyed() || this.filterByTime(clock.now()), 1100)
    if (flat) scene.morphTo2D(0.9)
    else scene.morphTo3D(0.9)
    // Nothing else asks for frames while the shape changes.
    const until = performance.now() + 1600
    const redraw = () => {
      if (this.widget.isDestroyed()) return
      scene.requestRender()
      if (performance.now() < until) requestAnimationFrame(redraw)
    }
    redraw()
  }

  // Satellites

  setSatellites(rows: ElementRow[]) {
    this.rows = rows
    this.indexOf = new Map(rows.map((r, i) => [r[0], i]))
    this.points.removeAll()
    const scale = new NearFarScalar(3e6, 1.5, 6e7, 0.75)
    this.satellites = rows.map((r) => {
      const bright = r[2] !== 'communications' && r[2] !== 'other' && r[2] !== 'debris'
      return this.points.add({
        id: `sat:${r[0]}`, position: Cartesian3.ZERO, show: false, pixelSize: r[2] === 'stations' ? 5 : bright ? 2.8 : 1.6, scaleByDistance: scale,
        color: Color.fromCssColorString(CATEGORY[r[2]].color).withAlpha(bright ? 0.95 : 0.62),
      })
    })
    this.spare = undefined
    this.busy = true
    this.worker.postMessage({ rows, time: clock.now() })
  }

  /** Which satellites to draw. The chosen one is always among them. */
  filterSatellites(show: boolean, categories: Category[], orbits: string[], radioOnly: boolean) {
    const allowed = new Set<string>(categories)
    const kinds = new Set(orbits)
    this.wanted = (r) => show && allowed.has(r[2]) && kinds.has(r[3]) && (!radioOnly || r[4] === 1)
    this.applyFilter()
  }

  private applyFilter() {
    let n = 0
    this.satellites.forEach((p, i) => {
      const placed = !Cartesian3.equals(p.position, Cartesian3.ZERO)
      const wanted = this.wanted(this.rows[i])
      if (wanted) n++
      p.show = placed && (wanted || p.id === this.selected)
    })
    this.shown = n
    this.widget.scene.requestRender()
  }
  shown = 0

  private scratch = new Cartesian3()
  private moveSatellites(positions: Float32Array) {
    if (positions.length !== this.satellites.length * 3) return
    for (let i = 0; i < this.satellites.length; i++) {
      const p = this.satellites[i]
      const x = positions[i * 3]
      if (Number.isNaN(x)) {
        // Elements too old to give an answer give no point, rather than a wrong one.
        p.show = false
        continue
      }
      this.scratch.x = x
      this.scratch.y = positions[i * 3 + 1]
      this.scratch.z = positions[i * 3 + 2]
      p.position = this.scratch
      p.show = p.id === this.selected || this.wanted(this.rows[i])
    }
    this.widget.scene.requestRender()
  }

  row(id: string | null): ElementRow | null {
    return id?.startsWith('sat:') ? this.rows[this.indexOf.get(Number(id.slice(4))) ?? -1] ?? null : null
  }

  // Layers on the ground

  setLayer(kind: Layer, items: LayerItem[]) {
    const layer = this.marks.get(kind)
    if (!layer) return
    layer.bills.removeAll()
    const look = LAYER[kind]
    const near = new NearFarScalar(2e6, 1.25, 3e7, 0.85)
    let list = items
    let counts: Map<string, number> | null = null
    if (kind === 'incident') {
      // Placed by country, so one mark for each with how many there are.
      counts = new Map()
      for (const i of items) if (i.country) counts.set(i.country, (counts.get(i.country) ?? 0) + 1)
      const seen = new Set<string>()
      list = items.filter((i) => i.country && !seen.has(i.country) && seen.add(i.country))
    }
    layer.all = list.map((item) => {
      const count = counts?.get(item.country!) ?? 1
      const size = kind === 'quake' ? 7 + Math.max(0, (item.size ?? 2.5) - 2.5) * 2.6 : kind === 'station' ? 5 : kind === 'place' ? 17 : kind === 'fire' ? 4 + Math.min(6, item.size ?? 1) : kind === 'jamming' ? 13 + (item.size ?? 1) : look.shape === 'arrow' ? (kind === 'plane' ? 15 : 12) : 11
      const color = item.category === 'emergency' ? '#ff4d5e' : look.color
      const billboard = layer.bills.add({
        id: counts ? `country:${item.country}` : item.id, image: markImage(look.shape === 'arrow' && item.course == null ? 'dot' : look.shape, color),
        // Pointing the way it goes: north is up on the ground, whichever way the globe is turned.
        ...(look.shape === 'arrow' && item.course != null ? { rotation: (-item.course * Math.PI) / 180, alignedAxis: Cartesian3.UNIT_Z } : {}),
        position: Cartesian3.fromDegrees(item.lon, item.lat, 8000), scale: size / 56, scaleByDistance: near,
      })
      return { billboard, item: counts ? { ...item, title: `${count} documented incident${count > 1 ? 's' : ''}` } : item, kind }
    })
    // The one that matters most keeps its mark where several would land on each other.
    layer.all.sort((a, b) => (b.item.size ?? 0) - (a.item.size ?? 0))
    this.filterByTime(clock.now())
    this.widget.scene.requestRender()
  }

  showLayer(kind: Layer, show: boolean) {
    const layer = this.marks.get(kind)
    if (layer) layer.bills.show = show
    this.filterByTime(clock.now())
    this.widget.scene.requestRender()
  }

  /** Hide what hasn't happened yet, and what is round the back or squeezed flat at the edge. */
  private filterByTime(time: number) {
    const { scene } = this.widget
    const camera = scene.camera.positionWC
    const far = Cartesian3.magnitude(camera)
    // Seen from this height, the edge is at this distance along the line of sight.
    const edge = scene.mode === SceneMode.SCENE3D ? (6.4e6 * 6.4e6) / far + 6.4e6 * 0.07 * Math.min(1, (far - 6.4e6) / 6e6) : -Infinity
    const facing = (p: Cartesian3) => Cartesian3.dot(p, camera) / far > edge
    // Marks never pile up: zoom in, and the ones that gave way appear.
    const crowd = new Set<number>()
    const cell = 11
    for (const [kind, { all, bills }] of this.marks) {
      if (!bills.show) continue
      const timed = kind === 'quake' || kind === 'natural' || kind === 'item'
      for (const m of all) {
        const at = timed && m.item.time ? Date.parse(m.item.time) : null
        let show = facing(m.billboard.position) && (at === null || (at <= time && (kind !== 'quake' || at > time - 7 * DAY)))
        if (show && m.billboard.id !== this.selected) {
          const on = SceneTransforms.worldToWindowCoordinates(scene, m.billboard.position)
          if (on) {
            const [x, y] = [Math.round(on.x / cell), Math.round(on.y / cell)]
            for (let i = -1; show && i <= 1; i++) for (let j = -1; j <= 1; j++) if (crowd.has((x + i) * 10_000 + y + j)) { show = false; break }
            if (show) crowd.add(x * 10_000 + y)
          }
        }
        if (m.billboard.show !== show) m.billboard.show = show
      }
    }
    const taken: [number, number, number][] = []
    for (let i = 0; i < this.labels.length; i++) {
      const l = this.labels.get(i)
      const at = facing(l.position) ? SceneTransforms.worldToWindowCoordinates(scene, l.position) : undefined
      // The bigger country comes first and keeps its name; one that would land on it waits until there is room.
      const half = l.text.length * 4 + 6
      const show = !!at && !taken.some(([x, y, w]) => Math.abs(x - at.x) < w + half && Math.abs(y - at.y) < 15)
      if (show) taken.push([at!.x, at!.y, half])
      if (l.show !== show) l.show = show
    }
  }

  // Selection

  select(id: string | null, at: { lat: number; lon: number } | null, title = '') {
    this.selected = id
    this.selectedAt = at && !id?.startsWith('country:') ? Cartesian3.fromDegrees(at.lon, at.lat, 9000) : null
    this.outline.removeAll()
    this.nameTag.removeAll()
    this.lastRing = 0
    this.lines.removeAll()
    if (id?.startsWith('country:')) {
      const c = this.countries.find((c) => c.iso === id.slice(8))
      for (const shape of c?.shapes ?? []) {
        this.outline.add({ positions: Cartesian3.fromDegreesArrayHeights(shape.rings[0].flatMap(([x, y]) => [x, y, 9000])), width: 2.2, material: colored('#7cf29a', 0.95) })
      }
    } else if (id) {
      this.nameTag.add({
        text: title.length > 42 ? `${title.slice(0, 40)}…` : title, font: '500 24px "IBM Plex Mono"', scale: 0.5, fillColor: Color.WHITE, pixelOffset: new Cartesian2(20, -14), position: this.selectedAt ?? Cartesian3.ZERO,
        show: !!this.selectedAt, outlineColor: Color.fromCssColorString('#04090d'), outlineWidth: 6, style: LabelStyle.FILL_AND_OUTLINE, disableDepthTestDistance: 3e6,
      })
    }
    this.applyFilter()
    this.drawSelected(clock.now())
    this.widget.scene.requestRender()
  }

  private drawSelected(time: number) {
    const row = this.row(this.selected)
    let at = this.selectedAt
    if (row) {
      const sat = record(row)
      const p = fixed(sat, new Date(time))
      at = p ? new Cartesian3(...p) : null
      // The orbit turns against the ground as Earth turns, so it is drawn again now and then.
      if (Math.abs(time - this.lastRing) > 30_000) {
        this.lastRing = time
        this.lines.removeAll()
        const points = ring(sat, new Date(time)).map((p) => new Cartesian3(...p))
        if (points.length > 2) this.lines.add({ positions: points, width: 1.6, material: colored(CATEGORY[row[2]].color, 0.75) })
      }
      this.onTracked(place(sat, new Date(time)))
      if (at) {
        // A line straight down, to see which spot on Earth it is above.
        const foot = this.widget.scene.globe.ellipsoid.scaleToGeodeticSurface(at)
        if (this.lines.length > 1) this.lines.remove(this.lines.get(1))
        if (foot) this.lines.add({ positions: [at, foot], width: 1, material: colored('#ffffff', 0.35) })
      }
    }
    this.halo.show = !!at
    if (at) this.halo.position = at
    if (this.nameTag.length) {
      const tag = this.nameTag.get(0)
      tag.show = !!at
      if (at) tag.position = at
    }
  }

  // The camera

  home(seconds = 1.4) {
    this.widget.camera.flyTo({ destination: Cartesian3.fromDegrees(14, 30, 15_000_000), duration: seconds })
  }

  fly(at: { lat: number; lon: number; height?: number }, seconds = 1.6) {
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches
    this.widget.camera.flyTo({ destination: Cartesian3.fromDegrees(at.lon, at.lat, at.height ?? 5_500_000), duration: still ? 0 : seconds, easingFunction: EasingFunction.QUADRATIC_IN_OUT })
  }

  /** Look at a satellite from far enough out to see its orbit. */
  flyToSatellite(id: string) {
    const row = this.row(id)
    const p = row && place(record(row), new Date(clock.now()))
    if (p) this.fly({ lat: p.lat, lon: p.lon, height: Math.min(1.6e8, Math.max(1.3e7, p.height * 1000 * 3.2)) })
  }

  zoom(factor: number) {
    const { camera } = this.widget
    const height = camera.positionCartographic.height
    if (factor < 1) camera.zoomIn(height * (1 - factor))
    else camera.zoomOut(height * (factor - 1))
    this.widget.scene.requestRender()
  }

  turn(right: number, up: number) {
    const { camera } = this.widget
    const angle = Math.min(0.35, (camera.positionCartographic.height / 2e7) * 0.25)
    if (this.widget.scene.mode === SceneMode.SCENE2D) {
      camera.moveRight(right * angle * 6.4e6)
      camera.moveUp(up * angle * 6.4e6)
    } else {
      camera.rotateRight(-right * angle)
      camera.rotateUp(-up * angle)
    }
    this.widget.scene.requestRender()
  }

  view(): View3D {
    const c = this.widget.camera.positionCartographic
    return { lat: CesiumMath.toDegrees(c.latitude), lon: CesiumMath.toDegrees(c.longitude), height: c.height }
  }

  private moved() {
    this.filterByTime(clock.now())
    this.onMoved(this.view())
  }

  // The pointer

  private at(position: Cartesian2) {
    const { scene } = this.widget
    const spot = scene.camera.pickEllipsoid(position, scene.globe.ellipsoid)
    if (!spot) return null
    const c = scene.globe.ellipsoid.cartesianToCartographic(spot)
    return { lat: CesiumMath.toDegrees(c.latitude), lon: CesiumMath.toDegrees(c.longitude) }
  }

  private picked(position: Cartesian2): string | null {
    // A few pixels of slack, for points this small.
    const found = this.widget.scene.pick(position, 9, 9)
    return typeof found?.id === 'string' ? found.id : null
  }

  private click(position: Cartesian2) {
    const id = this.picked(position)
    if (id) return this.onSelect(id)
    const spot = this.at(position)
    const country = spot && countryAt(this.countries, spot.lat, spot.lon)
    this.onSelect(country?.iso ? `country:${country.iso}` : null)
  }

  private hover(position: Cartesian2) {
    const id = this.picked(position)
    this.widget.canvas.style.cursor = id ? 'pointer' : 'grab'
    if (!id) return this.onHover(null)
    const row = this.row(id)
    if (row) return this.onHover({ x: position.x, y: position.y, id, title: row[1], kind: `${CATEGORY[row[2]].name} · ${row[3]}` })
    for (const [kind, { all }] of this.marks) {
      const m = all.find((m) => m.billboard.id === id)
      if (m) return this.onHover({ x: position.x, y: position.y, id, title: m.item.title, kind: LAYER[kind].name })
    }
    this.onHover(null)
  }
}

const colored = (css: string, alpha: number) => Material.fromType('Color', { color: Color.fromCssColorString(css).withAlpha(alpha) })

const images = new Map<string, HTMLCanvasElement>()
/** Small and crisp: a solid core, a dark rim to stand out against the ground, and a shape of its own. */
function markImage(shape: string, color: string): HTMLCanvasElement {
  const key = shape + color
  const known = images.get(key)
  if (known) return known
  const c = document.createElement('canvas')
  c.width = c.height = 64
  const g = c.getContext('2d')!
  g.lineJoin = 'round'
  const path = new Path2D()
  if (shape === 'ring') path.arc(32, 32, 15, 0, Math.PI * 2)
  else if (shape === 'dot') path.arc(32, 32, 22, 0, Math.PI * 2)
  else if (shape === 'arrow') { path.moveTo(32, 4); path.lineTo(52, 56); path.lineTo(32, 44); path.lineTo(12, 56); path.closePath() }
  else if (shape === 'triangle') { path.moveTo(32, 8); path.lineTo(56, 51); path.lineTo(8, 51); path.closePath() }
  else if (shape === 'diamond') { path.moveTo(32, 6); path.lineTo(56, 32); path.lineTo(32, 58); path.lineTo(8, 32); path.closePath() }
  else if (shape === 'plus') { path.rect(25, 8, 14, 48); path.rect(8, 25, 48, 14) }
  else path.roundRect(12, 12, 40, 40, 6)
  g.strokeStyle = 'rgba(3,8,12,.75)'
  g.lineWidth = 9
  g.stroke(path)
  g.fillStyle = color
  g.fill(path)
  if (shape === 'ring') {
    g.strokeStyle = color
    g.globalAlpha = 0.75
    g.lineWidth = 3.5
    g.beginPath()
    g.arc(32, 32, 27, 0, Math.PI * 2)
    g.stroke()
  }
  images.set(key, c)
  return c
}

function haloImage() {
  const c = document.createElement('canvas')
  c.width = c.height = 96
  const g = c.getContext('2d')!
  g.strokeStyle = '#7cf29a'
  g.lineWidth = 4
  // Four corners, like a sight.
  for (const [x, y] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) {
    g.beginPath()
    g.moveTo(48 + 38 * x, 48 + 18 * y)
    g.lineTo(48 + 38 * x, 48 + 38 * y)
    g.lineTo(48 + 18 * x, 48 + 38 * y)
    g.stroke()
  }
  return c
}
