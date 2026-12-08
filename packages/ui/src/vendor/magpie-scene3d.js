/*!
 * Agent Office 3D — a real WebGL office scene for the magpie page.
 *
 * This file is a classic script (no modules, no bundler at runtime). It uses
 * the locally bundled three.js in page/three.min.js and exposes the global
 * `AgentOfficeScene3D` constructor.
 *
 * three.js r169 is bundled in page/three.min.js under the MIT License:
 *   Copyright © 2010-2024 three.js authors
 *   Permission is hereby granted, free of charge, to any person obtaining a
 *   copy of this software and associated documentation files (the "Software"),
 *   to deal in the Software without restriction, including without limitation
 *   the rights to use, copy, modify, merge, publish, distribute, sublicense,
 *   and/or sell copies of the Software, and to permit persons to whom the
 *   Software is furnished to do so, subject to the following conditions:
 *   The above copyright notice and this permission notice shall be included in
 *   all copies or substantial portions of the Software.
 *   THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 *   IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 *   FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 *   AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 *   LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
 *   FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER
 *   DEALINGS IN THE SOFTWARE.
 *
 * The magpie page has connect-src 'none', so every asset here is procedural:
 * boxes, cylinders, spheres, canvas-drawn textures and bundled JS only.
 */
(function (global) {
  "use strict"

  const VERSION = "1.0.0"
  const TAU = Math.PI * 2
  const THREE = global.THREE || null
  const MAX_AGENTS = 32
  const FURN_BASE = "/models/furniture/"
  const KENNEY_CHARACTERS = [
    "/models/characters/character-male-a.glb",
    "/models/characters/character-female-a.glb",
    "/models/characters/character-male-b.glb",
    "/models/characters/character-female-b.glb",
    "/models/characters/character-male-c.glb",
    "/models/characters/character-female-c.glb",
    "/models/characters/character-male-d.glb",
    "/models/characters/character-female-d.glb",
  ]

  // ---------------------------------------------------------------------
  // pure helpers — safe with no THREE, no DOM and no WebGL (bun tests)
  // ---------------------------------------------------------------------

  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v)

  function hashKey(s) {
    let h = 2166136261
    for (const c of String(s)) h = Math.imul(h ^ c.codePointAt(0), 16777619)
    return h >>> 0
  }

  function mulberry32(seed) {
    let a = seed >>> 0
    return function () {
      a = (a + 0x6d2b79f5) >>> 0
      let t = a
      t = Math.imul(t ^ (t >>> 15), t | 1)
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
  }

  function parseColor(input) {
    if (typeof input !== "string") return null
    const s = input.trim().toLowerCase()
    if (!s) return null
    if (s[0] === "#") {
      const h = s.slice(1)
      if (!/^[0-9a-f]+$/.test(h)) return null
      if (h.length === 3) return [parseInt(h[0] + h[0], 16), parseInt(h[1] + h[1], 16), parseInt(h[2] + h[2], 16)]
      if (h.length === 6) return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]
      return null
    }
    let m = s.match(/^rgba?\(([^)]+)\)$/)
    if (m) {
      const p = m[1].split(/[,\s/]+/).filter(Boolean).map((x) => x.endsWith("%") ? Number(x.slice(0, -1)) * 2.55 : Number(x))
      if (p.length < 3 || p.some((n) => !isFinite(n))) return null
      return [clamp(Math.round(p[0]), 0, 255), clamp(Math.round(p[1]), 0, 255), clamp(Math.round(p[2]), 0, 255)]
    }
    m = s.match(/^hsla?\(([^)]+)\)$/)
    if (m) {
      const p = m[1].split(/[,\s/]+/).filter(Boolean)
      const h = ((Number(p[0]) % 360) + 360) % 360
      const sat = clamp(Number(String(p[1] || "0").replace("%", "")) / 100, 0, 1)
      const lig = clamp(Number(String(p[2] || "0").replace("%", "")) / 100, 0, 1)
      if (!isFinite(h) || !isFinite(sat) || !isFinite(lig)) return null
      const a = sat * Math.min(lig, 1 - lig)
      const f = (n) => {
        const k = (n + h / 30) % 12
        return Math.round(255 * (lig - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))))
      }
      return [f(0), f(8), f(4)]
    }
    return null
  }

  function toHex(rgb) {
    const h = (n) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, "0")
    return "#" + h(rgb[0]) + h(rgb[1]) + h(rgb[2])
  }

  function colorToHex(input, fallback) {
    const rgb = parseColor(input)
    return rgb ? toHex(rgb) : (fallback || "#8a94a6")
  }

  function mixColor(a, b, t) {
    const A = parseColor(a) || [128, 128, 128]
    const B = parseColor(b) || [128, 128, 128]
    const k = clamp(Number(t) || 0, 0, 1)
    return toHex([A[0] + (B[0] - A[0]) * k, A[1] + (B[1] - A[1]) * k, A[2] + (B[2] - A[2]) * k])
  }

  function lighten(c, f) { return mixColor(c, "#ffffff", f) }
  function darken(c, f) { return mixColor(c, "#000000", f) }

  // local clock -> sky / sun / window tint. Keyframes are interpolated so the
  // office drifts from night through dawn, noon, dusk and back.
  const SKY_KEYS = [
    { h: 0, sky: "#080d1a", sun: "#9db4e8", sunI: 0.12, ambient: 0.26, day: 0.02, window: "#21305c", label: "night" },
    { h: 5, sky: "#101a32", sun: "#a8b8dc", sunI: 0.16, ambient: 0.3, day: 0.06, window: "#33406b", label: "night" },
    { h: 6.5, sky: "#e8a06a", sun: "#ffb46b", sunI: 0.9, ambient: 0.42, day: 0.35, window: "#ffcf9a", label: "dawn" },
    { h: 8.5, sky: "#8bc4ef", sun: "#ffe7c2", sunI: 1.8, ambient: 0.55, day: 0.82, window: "#d9efff", label: "morning" },
    { h: 12, sky: "#9ecdf7", sun: "#fff4dc", sunI: 2.35, ambient: 0.62, day: 1, window: "#e6f5ff", label: "noon" },
    { h: 16.5, sky: "#a8c7e8", sun: "#ffd9a0", sunI: 1.7, ambient: 0.54, day: 0.85, window: "#ffe7c4", label: "afternoon" },
    { h: 18.5, sky: "#e07a55", sun: "#ff995c", sunI: 0.85, ambient: 0.43, day: 0.42, window: "#ffab78", label: "dusk" },
    { h: 20, sky: "#333f61", sun: "#b7c4e8", sunI: 0.3, ambient: 0.33, day: 0.18, window: "#59679b", label: "evening" },
    { h: 22, sky: "#101832", sun: "#94a9d8", sunI: 0.14, ambient: 0.27, day: 0.05, window: "#2b3968", label: "night" },
    { h: 24, sky: "#080d1a", sun: "#9db4e8", sunI: 0.12, ambient: 0.26, day: 0.02, window: "#21305c", label: "night" },
  ]

  function timeOfDay(date) {
    const d = date instanceof Date && !isNaN(date.getTime()) ? date : new Date()
    const hour = d.getHours() + d.getMinutes() / 60 + d.getSeconds() / 3600
    let i = 0
    while (i < SKY_KEYS.length - 2 && SKY_KEYS[i + 1].h <= hour) i++
    const a = SKY_KEYS[i], b = SKY_KEYS[i + 1]
    const span = Math.max(1e-6, b.h - a.h)
    const t = clamp((hour - a.h) / span, 0, 1)
    const lerp = (x, y) => x + (y - x) * t
    return {
      hour, minutes: d.getHours() * 60 + d.getMinutes(), phase: t < 0.5 ? a.label : b.label,
      sky: mixColor(a.sky, b.sky, t),
      sun: mixColor(a.sun, b.sun, t),
      sunIntensity: lerp(a.sunI, b.sunI),
      ambient: lerp(a.ambient, b.ambient),
      dayFactor: lerp(a.day, b.day),
      window: mixColor(a.window, b.window, t),
      label: t < 0.5 ? a.label : b.label,
    }
  }

  /**
   * 根据小时数与灯光模式计算室内照明开关系数（0 = 全关，1 = 全开）：
   * - auto: 07:30~17:30 关灯(0)，17:30~18:30 傍晚渐亮，18:30~次日06:30 开灯(1)，06:30~07:30 清晨渐熄
   */
  function computeLampFactor(hour, mode) {
    if (mode === "on") return 1
    if (mode === "off") return 0
    const h = ((Number(hour) % 24) + 24) % 24
    if (h >= 18.5 || h < 6.5) return 1
    if (h >= 7.5 && h < 17.5) return 0
    if (h >= 17.5 && h < 18.5) return clamp((h - 17.5) / 1.0, 0, 1)
    return clamp(1 - (h - 6.5) / 1.0, 0, 1)
  }

  function formatClockHHMMSS(date) {
    const d = date instanceof Date && !isNaN(date.getTime()) ? date : new Date()
    const pad = (n) => String(n).padStart(2, "0")
    return pad(d.getHours()) + ":" + pad(d.getMinutes()) + ":" + pad(d.getSeconds())
  }

  const clampZoom = (z) => clamp(isFinite(Number(z)) ? Number(z) : 1.05, 0.55, 3)
  const clampPolar = (p) => clamp(isFinite(Number(p)) ? Number(p) : 0.96, 0.35, 1.42)
  function wrapAzimuth(a) {
    let x = isFinite(Number(a)) ? Number(a) : 0.82
    x = ((x + Math.PI) % TAU + TAU) % TAU - Math.PI
    return x
  }

  // A fake projector can be passed in tests: {project(p) -> {x,y,z} (NDC)}.
  // Real Camera objects also work because their .project() mutates and returns
  // the vector. Returns CSS pixel coordinates and a visibility flag.
  function projectToScreen(point, projector, width, height) {
    if (!point || !projector) return { x: 0, y: 0, visible: false }
    let ndc = null
    try {
      if (typeof projector === "function") ndc = projector(point)
      else if (typeof projector.project === "function") ndc = projector.project({ x: point.x, y: point.y, z: point.z })
    } catch (err) { ndc = null }
    if (!ndc || !isFinite(ndc.x) || !isFinite(ndc.y) || !isFinite(ndc.z)) return { x: 0, y: 0, visible: false }
    const w = isFinite(width) && width > 0 ? width : 1
    const h = isFinite(height) && height > 0 ? height : 1
    const x = (ndc.x + 1) * 0.5 * w
    const y = (1 - ndc.y) * 0.5 * h
    const visible = ndc.z >= -1 && ndc.z <= 1 && ndc.x >= -1 && ndc.x <= 1 && ndc.y >= -1 && ndc.y <= 1
    return { x, y, visible }
  }

  // ---------------------------------------------------------------------
  // scene registry: palette, texture style and the props that place it
  // ---------------------------------------------------------------------

  const THEMES = {
    office: {
      id: "office", label: "Office", note: "space-station office",
      floor: "#c7aa81", floorStyle: "wood", wall: "#dfe7f1", trim: "#f8fbff", accent: "#3b82f6",
      desk: "#a4774f", chair: "#334155", metal: "#94a3b8", wood: "#8b5e3c", sofa: "#5b6ee1",
      plant: "#2f9e63", skyDay: "#9ecdf7", skyNight: "#0b1224", windowDay: "#d9efff", windowNight: "#2b3968",
      fog: "#0a1020", ambient: "#dfeaff",
      props: ["coffee", "pingpong", "bookshelf", "vending", "whiteboard", "arcade"],
    },
    station: {
      id: "station", label: "Station", note: "orbital command deck",
      floor: "#3d5069", floorStyle: "metal", wall: "#587089", trim: "#9db6cd", accent: "#22d3ee",
      desk: "#5c7288", chair: "#1e293b", metal: "#b6c5d6", wood: "#42546a", sofa: "#33708f",
      plant: "#24a58a", skyDay: "#17314b", skyNight: "#050a16", windowDay: "#8ff6ff", windowNight: "#123b62",
      fog: "#071120", ambient: "#d6f3ff",
      props: ["coffee", "bookshelf", "whiteboard", "console", "reactor", "holo"],
    },
    cafe: {
      id: "cafe", label: "Café", note: "coffee shop corner",
      floor: "#a9744f", floorStyle: "wood", wall: "#f0ddc4", trim: "#fff8ec", accent: "#d97706",
      desk: "#8d5a3b", chair: "#6b4226", metal: "#b08968", wood: "#7a4a2b", sofa: "#b45309",
      plant: "#3f8f5a", skyDay: "#ffe1b8", skyNight: "#1a1220", windowDay: "#ffe9c9", windowNight: "#59405f",
      fog: "#1b120b", ambient: "#ffe8c7",
      props: ["coffee", "cafe", "bookshelf"],
    },
    castle: {
      id: "castle", label: "Castle", note: "stone keep",
      floor: "#777167", floorStyle: "stone", wall: "#928b7e", trim: "#c9c1ae", accent: "#b08d57",
      desk: "#6b4d32", chair: "#4a3525", metal: "#8f8a80", wood: "#5d432c", sofa: "#8b2f3c",
      plant: "#5b7c4d", skyDay: "#a9c7e8", skyNight: "#0c1020", windowDay: "#cfe4ff", windowNight: "#27355c",
      fog: "#0b0c12", ambient: "#e8dfc8",
      props: ["throne", "banners", "braziers", "bookshelf"],
    },
    pirate: {
      id: "pirate", label: "Pirate", note: "ship deck",
      floor: "#7a5230", floorStyle: "plank", wall: "#6b4a2f", trim: "#c79a63", accent: "#d4a017",
      desk: "#7a4c28", chair: "#4b2f1b", metal: "#8b7355", wood: "#5a3a20", sofa: "#7c4a2d",
      plant: "#4e7a3f", skyDay: "#8fd0e8", skyNight: "#081424", windowDay: "#cfeeff", windowNight: "#1d3557",
      fog: "#0a0d14", ambient: "#ffe4b0",
      props: ["barrels", "treasure", "mast", "cannons"],
    },
    graveyard: {
      id: "graveyard", label: "Graveyard", note: "moonlit graves",
      floor: "#3d4448", floorStyle: "stone", wall: "#4e565c", trim: "#8a9298", accent: "#8b5cf6",
      desk: "#4b4a50", chair: "#2b2d33", metal: "#7c858c", wood: "#3b3530", sofa: "#4c3f63",
      plant: "#4f6b57", skyDay: "#8391a8", skyNight: "#070a12", windowDay: "#b9c6dc", windowNight: "#25345c",
      fog: "#05070b", ambient: "#cfd6e8",
      props: ["tombstones", "deadtrees", "candles", "bookshelf", "arcade"],
    },
    library: {
      id: "library", label: "Library", note: "twilight reading hall",
      floor: "#554438", floorStyle: "plank", wall: "#746354", trim: "#b5a080", accent: "#4f8a5b",
      desk: "#947655", chair: "#594a40", metal: "#b5a080", wood: "#493d35", sofa: "#80434b",
      plant: "#4f8a5b", skyDay: "#88758d", skyNight: "#2a3157", windowDay: "#d9b58b", windowNight: "#9db4e8",
      fog: "#29303c", ambient: "#e9dcc3", props: ["bookshelf", "ornaments"],
    },
    cyberlab: {
      id: "cyberlab", label: "Cyberlab", note: "neon research cells",
      floor: "#293544", floorStyle: "metal", wall: "#40536a", trim: "#839aac", accent: "#39ced6",
      desk: "#617b90", chair: "#344759", metal: "#839aac", wood: "#40536a", sofa: "#536584",
      plant: "#39ced6", skyDay: "#40536a", skyNight: "#1d2330", windowDay: "#8de5e8", windowNight: "#5784ac",
      fog: "#1d2330", ambient: "#c9e3ed", props: ["coffee", "ornaments"],
    },
    greenhouse: {
      id: "greenhouse", label: "Greenhouse", note: "sunlit botanical conservatory",
      floor: "#617466", floorStyle: "stone", wall: "#91a898", trim: "#d4dfc4", accent: "#73a66a",
      desk: "#a5b18b", chair: "#526d5a", metal: "#9bafaa", wood: "#63734d", sofa: "#899a65",
      plant: "#4f8a5b", skyDay: "#b9d8df", skyNight: "#344757", windowDay: "#e4ebcb", windowNight: "#9db4e8",
      fog: "#344757", ambient: "#e4ebcb", props: ["coffee", "ornaments"],
    },
    arctic: {
      id: "arctic", label: "Arctic", note: "polar field station",
      floor: "#778e9f", floorStyle: "metal", wall: "#a2b9c7", trim: "#d8e6eb", accent: "#e2b04a",
      desk: "#b2c4cb", chair: "#526a80", metal: "#8198ab", wood: "#637c8b", sofa: "#738eaa",
      plant: "#8aaab0", skyDay: "#d8e6eb", skyNight: "#526a80", windowDay: "#e7eff0", windowNight: "#9db4e8",
      fog: "#526a80", ambient: "#d8e6eb", props: ["coffee", "ornaments"],
    },
    rainynight: {
      id: "rainynight", label: "Rainy Night", note: "rain-soaked midnight studio",
      floor: "#536071", floorStyle: "plank", wall: "#526173", trim: "#8294a5", accent: "#e3a85c",
      desk: "#b08a63", chair: "#6a7180", metal: "#687b8c", wood: "#765943", sofa: "#aa765a",
      plant: "#688a78", skyDay: "#101b2c", skyNight: "#101b2c", windowDay: "#7492a9", windowNight: "#7492a9",
      fog: "#101b2c", ambient: "#d7d8d2", props: ["coffee", "ornaments"],
    },
  }

  const SCENE_IDS = ["office", "station", "cafe", "castle", "pirate", "graveyard", "library", "cyberlab", "greenhouse", "arctic", "rainynight"]
  const SCENES = {}
  for (const id of SCENE_IDS) SCENES[id] = THEMES[id]
  const themeFor = (id) => (THEMES[id] ? THEMES[id] : THEMES.office)

  // ---------------------------------------------------------------------
  // deterministic room layout, seats and activity props
  // ---------------------------------------------------------------------

  const ROOM = { w: 16, d: 12, wall: 3.2 }
  const ENTRY = [0.95, 2.6]

  // x,z is the desk's north-west corner; seat is where the worker sits.
  const DESKS = [
    { x: 3.2, z: 0.55, w: 1.7, d: 0.9, seat: [4.05, 1.95], face: "n" },
    { x: 5.9, z: 0.55, w: 1.7, d: 0.9, seat: [6.75, 1.95], face: "n" },
    { x: 8.6, z: 0.55, w: 1.7, d: 0.9, seat: [9.45, 1.95], face: "n" },
    { x: 11.3, z: 0.55, w: 1.7, d: 0.9, seat: [12.15, 1.95], face: "n" },
    { x: 10.6, z: 4.6, w: 1.6, d: 0.8, seat: [11.4, 4.0], face: "s", island: true },
    { x: 12.4, z: 4.6, w: 1.6, d: 0.8, seat: [13.2, 4.0], face: "s", island: true },
    { x: 10.6, z: 5.4, w: 1.6, d: 0.8, seat: [11.4, 6.75], face: "n", island: true },
    { x: 12.4, z: 5.4, w: 1.6, d: 0.8, seat: [13.2, 6.75], face: "n", island: true },
  ]

  const SOFA = [[0.82, 4.95], [0.82, 5.65], [0.82, 6.35], [0.82, 7.45], [0.82, 8.25], [3.35, 10.35]]
  const SOFA_FACE = ["e", "e", "e", "e", "e", "n"]
  const PINGPONG_SPOTS = [[2.78, 4.65], [6.12, 4.65]]
  const PINGPONG_FACE = ["e", "w"]
  const COFFEE_SPOTS = [[1.35, 1.48], [2.15, 1.48]]
  const COFFEE_FACE = ["n", "n"]
  const VENDING_SPOTS = [[14.38, 7.65]]
  const VENDING_FACE = ["e"]
  const BOOKSHELF_SPOTS = [[14.65, 1.9], [14.65, 2.95]]
  const BOOKSHELF_FACE = ["e", "e"]

  const ZONE = { x: 4.2, z: 7.2, w: 4.4, d: 3.4 }
  const ZONE_SPOTS = []
  for (let j = 0; j < 3; j++) for (let i = 0; i < 4; i++) {
    ZONE_SPOTS.push([ZONE.x + 0.6 + i * 1.05 + (j % 2) * 0.3, ZONE.z + 0.6 + j * 1.05])
  }
  const ERROR_SPOTS = [[12.3, 9.6], [14.3, 8.6], [12.9, 10.45], [14.3, 10.3]]
  const WANDER = [[7.0, 4.4], [8.6, 5.7], [6.0, 5.8], [9.0, 8.0], [10.2, 9.0], [2.8, 3.2], [5.0, 3.4], [9.6, 2.9], [3.5, 6.6]]
  const DOOR = [0.6, 2.6]

  const FACE = { n: [0, -1], s: [0, 1], e: [1, 0], w: [-1, 0] }
  const faceAngle = (face) => {
    const f = FACE[face] || FACE.s
    return Math.atan2(f[0], f[1])
  }

  // Furniture that cannot be walked through. Doors/aisles are elsewhere.
  const BLOCKERS = [
    ...DESKS.map((d) => [d.x, d.z, d.w, d.d]),
    [0.0, 4.45, 1.10, 4.42],       // west sofa
    [1.82, 6.82, 0.80, 1.36],      // coffee table
    [2.75, 9.9, 1.2, 1.15],        // south armchair
    [0.48, 0.0, 2.38, 0.98],       // coffee bar
    [3.2, 3.9, 2.5, 1.5],          // ping-pong table
    [15.25, 1.25, 0.75, 2.3],      // bookshelf
    [15.05, 7.12, 0.90, 1.06],     // vending machine
    [14.76, 8.98, 1.15, 0.98],     // arcade cabinet
  ]

  const WALL_PAD = 0.22
  function blockedAt(x, z, pad, blockers) {
    const p = pad == null ? 0.15 : pad
    const bs = blockers || BLOCKERS
    if (x < WALL_PAD + p || z < WALL_PAD + p || x > ROOM.w - WALL_PAD - p || z > ROOM.d - WALL_PAD - p) return true
    for (const b of bs) {
      if (x >= b[0] - p && x <= b[0] + b[2] + p && z >= b[1] - p && z <= b[1] + b[3] + p) return true
    }
    return false
  }

  function sampleRoute(route, blockers, pad) {
    const p = pad == null ? 0.15 : pad
    for (let i = 0; i < route.length - 1; i++) {
      const a = route[i], b = route[i + 1]
      const n = Math.max(2, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.12))
      for (let k = 0; k <= n; k++) {
        const x = a[0] + ((b[0] - a[0]) * k) / n
        const z = a[1] + ((b[1] - a[1]) * k) / n
        if (blockedAt(x, z, p, blockers)) return { x, z, segment: i }
      }
    }
    return null
  }

  // the same test, but allow the last segment into a seat (sofa/desk)
  function routeBlocked(route, options) {
    const o = options || {}
    if (!Array.isArray(route) || route.length < 2) return null
    const last = o.ignoreLast ? route.length - 1 : route.length
    const hit = sampleRoute(route.slice(0, last), o.blockers, o.pad)
    return hit ? { x: hit.x, z: hit.z, segment: hit.segment } : null
  }

  const HUBS = {
    wn: [2.6, 2.9], cn: [9.4, 2.9], ws: [2.6, 6.2], cs: [9.4, 6.2], se: [9.4, 8.8],
  }
  const HUB_EDGES = [["wn", "cn"], ["wn", "ws"], ["cn", "cs"], ["ws", "cs"], ["cs", "se"]]

  function segmentClear(a, b, pad) {
    return sampleRoute([a, b], BLOCKERS, pad == null ? 0.16 : pad) === null
  }

  function nearestHub(x, z) {
    let best = null, bestD = Infinity
    for (const id of Object.keys(HUBS)) {
      const h = HUBS[id]
      const d = Math.hypot(h[0] - x, h[1] - z)
      if (d < bestD && segmentClear([x, z], h)) { bestD = d; best = id }
    }
    return best
  }

  function hubPath(a, b) {
    if (a === b) return [a]
    const prev = { [a]: null }
    const q = [a]
    while (q.length) {
      const cur = q.shift()
      for (const [x, y] of HUB_EDGES) {
        for (const [m, n] of [[x, y], [y, x]]) {
          if (cur !== m || prev[n] !== undefined) continue
          prev[n] = m
          if (n === b) {
            const out = [b]
            let k = b
            while (prev[k] != null) { k = prev[k]; out.unshift(k) }
            return out
          }
          q.push(n)
        }
      }
    }
    return [a, b]
  }

  function laneRoute(route, offset) {
    if (!offset || !Array.isArray(route) || route.length < 3) return route
    return route.map((p, i) => {
      if (i === 0 || i === route.length - 1) return [p[0], p[1]]
      const a = route[i - 1], c = route[i + 1]
      let ax = p[0] - a[0], az = p[1] - a[1], bx = c[0] - p[0], bz = c[1] - p[1]
      const la = Math.max(1e-6, Math.hypot(ax, az)), lb = Math.max(1e-6, Math.hypot(bx, bz))
      ax /= la; az /= la; bx /= lb; bz /= lb
      let nx = -(az + bz), nz = ax + bx
      const ln = Math.max(1e-6, Math.hypot(nx, nz))
      nx /= ln; nz /= ln
      return [p[0] + nx * offset, p[1] + nz * offset]
    })
  }

  function dedupeRoute(route) {
    const out = []
    for (const p of route) {
      const q = out[out.length - 1]
      if (!q || Math.hypot(q[0] - p[0], q[1] - p[1]) > 1e-6) out.push([p[0], p[1]])
    }
    return out
  }

  function connectRoute(from, targetRoute) {
    const route = Array.isArray(targetRoute) ? targetRoute : [ENTRY]
    if (!from) return dedupeRoute(route)
    let hub = nearestHub(from[0], from[1])
    if (!hub) return dedupeRoute([from, ...route])
    let targetHub = null, targetIdx = -1
    for (let i = route.length - 1; i >= 0; i--) {
      for (const id of Object.keys(HUBS)) {
        if (Math.hypot(HUBS[id][0] - route[i][0], HUBS[id][1] - route[i][1]) < 1e-6) { targetHub = id; targetIdx = i; break }
      }
      if (targetHub) break
    }
    if (!targetHub) return dedupeRoute([from, ...route])
    const ids = hubPath(hub, targetHub)
    const mids = ids.map((id) => HUBS[id])
    return dedupeRoute([from, ...mids, ...route.slice(targetIdx + 1)])
  }

  function exitRoute(from) {
    const hub = nearestHub(from[0], from[1])
    if (!hub) return dedupeRoute([from, ENTRY])
    return dedupeRoute([from, ...hubPath(hub, "wn").map((id) => HUBS[id]), ENTRY])
  }

  function deskRoute(d) {
    const [x, z] = d.seat
    if (z < 3.4) return dedupeRoute([ENTRY, HUBS.wn, [x, 2.9], [x, z]])
    if (z < 5.2) return dedupeRoute([ENTRY, HUBS.wn, HUBS.cn, [9.4, 3.4], [x, 3.4], [x, z]])
    return dedupeRoute([ENTRY, HUBS.wn, HUBS.ws, HUBS.cs, [9.4, 7.35], [x, 7.35], [x, z]])
  }

  function routeFor(kind, x, z, face) {
    if (kind === "desk") return dedupeRoute([ENTRY, HUBS.wn, [x, 2.9], [x, z]])
    if (kind === "pingpong") return dedupeRoute([ENTRY, HUBS.wn, [x, 2.9], [x, z]])
    if (kind === "coffee") return dedupeRoute([ENTRY, HUBS.wn, [x, 2.6], [x, z]])
    if (kind === "vending") return dedupeRoute([ENTRY, HUBS.wn, HUBS.ws, HUBS.cs, [9.4, 7.65], [x, 7.65], [x, z]])
    if (kind === "bookshelf") return dedupeRoute([ENTRY, HUBS.wn, HUBS.cn, [x, 2.9], [x, z]])
    if (kind === "sofa") {
      if (face === "e") return dedupeRoute([ENTRY, HUBS.wn, [1.46, 2.9], [1.46, z], [x, z]])
      return dedupeRoute([ENTRY, HUBS.wn, HUBS.ws, [x, 6.2], [x, 9.6], [x, z]])
    }
    if (kind === "zone") return dedupeRoute([ENTRY, HUBS.wn, HUBS.ws, [x, 6.2], [x, z]])
    if (kind === "error") return dedupeRoute([ENTRY, HUBS.wn, HUBS.ws, HUBS.cs, HUBS.se, [x, 8.8], [x, z]])
    // wandering: take the first candidate aisle path that is really clear
    const candidates = [
      dedupeRoute([ENTRY, HUBS.wn, [x, 2.9], [x, z]]),
      dedupeRoute([ENTRY, HUBS.wn, HUBS.ws, [x, 6.2], [x, z]]),
      dedupeRoute([ENTRY, HUBS.wn, HUBS.ws, HUBS.cs, HUBS.se, [x, 8.8], [x, z]]),
      dedupeRoute([ENTRY, HUBS.wn, HUBS.ws, [x, 6.2], [x, z]]),
    ]
    for (const c of candidates) if (!routeBlocked(c)) return c
    return candidates[0]
  }

  function makeSpot(kind, id, x, z, face, y, route) {
    return { id, kind, x, z, y: y == null ? 0 : y, face: face || "s", route: route || routeFor(kind, x, z, face) }
  }

  const SPOTS = {
    desk: DESKS.map((d, i) => makeSpot("desk", "desk-" + i, d.seat[0], d.seat[1], d.face, 0.46, deskRoute(d))),
    pingpong: PINGPONG_SPOTS.map((s, i) => makeSpot("pingpong", "pingpong-" + i, s[0], s[1], PINGPONG_FACE[i], 0, null)),
    coffee: COFFEE_SPOTS.map((s, i) => makeSpot("coffee", "coffee-" + i, s[0], s[1], COFFEE_FACE[i], 0, null)),
    vending: VENDING_SPOTS.map((s, i) => makeSpot("vending", "vending-" + i, s[0], s[1], VENDING_FACE[i], 0, null)),
    bookshelf: BOOKSHELF_SPOTS.map((s, i) => makeSpot("bookshelf", "bookshelf-" + i, s[0], s[1], BOOKSHELF_FACE[i], 0, null)),
    sofa: SOFA.map((s, i) => makeSpot("sofa", "sofa-" + i, s[0], s[1], SOFA_FACE[i], 0.4, routeFor("sofa", s[0], s[1], SOFA_FACE[i]))),
    zone: ZONE_SPOTS.map((s, i) => makeSpot("zone", "zone-" + i, s[0], s[1], "s", 0, null)),
    error: ERROR_SPOTS.map((s, i) => makeSpot("error", "error-" + i, s[0], s[1], "s", 0, null)),
    wander: WANDER.map((s, i) => makeSpot("wander", "wander-" + i, s[0], s[1], "s", 0, null)),
  }
  // spot routes generated before SPOTS existed are rebuilt here (no cycles)
  for (const kind of Object.keys(SPOTS)) {
    for (const spot of SPOTS[kind]) {
      spot.route = (kind === "zone" || kind === "error" || kind === "wander" || kind === "pingpong" || kind === "coffee" || kind === "vending" || kind === "bookshelf")
        ? routeFor(kind, spot.x, spot.z, spot.face)
        : spot.route
    }
  }
  const SPOT_BY_ID = new Map()
  for (const kind of Object.keys(SPOTS)) for (const spot of SPOTS[kind]) SPOT_BY_ID.set(spot.id, spot)

  const POOLS = {
    desk: SPOTS.desk, pingpong: SPOTS.pingpong, coffee: SPOTS.coffee, vending: SPOTS.vending, bookshelf: SPOTS.bookshelf, sofa: SPOTS.sofa, zone: SPOTS.zone, error: SPOTS.error, wander: SPOTS.wander,
  }
  const FALLBACKS = {
    desk: ["wander", "zone"], pingpong: ["sofa", "wander"], coffee: ["sofa", "wander"], vending: ["coffee", "sofa", "wander"], bookshelf: ["sofa", "wander"], sofa: ["wander", "zone"], zone: ["wander"], error: ["zone", "wander"], wander: ["zone"],
  }

  function spotKindForStatus(status) {
    switch (String(status || "").toLowerCase()) {
      case "waiting": return "zone"
      case "error": return "error"
      case "done": return "sofa"
      case "thinking": case "executing": case "replying": case "working": return "desk"
      default: return "wander"
    }
  }

  function seatFor(key, kindOrStatus) {
    const kind = POOLS[kindOrStatus] ? kindOrStatus : spotKindForStatus(kindOrStatus)
    const pool = POOLS[kind] || SPOTS.wander
    return pool[hashKey(key) % pool.length]
  }

  function assignSeats(list) {
    const used = new Set()
    const out = {}
    const valid = (Array.isArray(list) ? list : []).filter((a) => a && typeof a === "object" && a.key != null)
      .slice().sort((a, b) => String(a.key).localeCompare(String(b.key)))
    for (const a of valid) {
      const kind = spotKindForStatus(a.status)
      const order = [kind, ...(FALLBACKS[kind] || [])]
      let found = null
      for (const k of [...new Set([...order, ...Object.keys(POOLS)])]) {
        const pool = POOLS[k]
        if (!pool) continue
        const start = hashKey(a.key) % pool.length
        for (let i = 0; i < pool.length; i++) {
          const p = pool[(start + i) % pool.length]
          if (!used.has(p.id)) { found = p; break }
        }
        if (found) break
      }
      if (found) { used.add(found.id); out[String(a.key)] = found.id }
    }
    return out
  }

  const LAYOUT = {
    ROOM, DESKS, SOFA, SOFA_FACE, ZONE, ZONE_SPOTS, ERROR_SPOTS, WANDER, DOOR, ENTRY,
    HUBS, SPOTS, SPOT_BY_ID, POOLS, BLOCKERS, assignSeats, seatFor, spotKindForStatus,
    routeFor, connectRoute, exitRoute, laneRoute, blockedAt, routeBlocked, sampleRoute,
  }

  // ---------------------------------------------------------------------
  // rendering starts here; everything below is a no-op without a canvas
  // ---------------------------------------------------------------------

  const QUALITIES = {
    low: { dpr: 1, shadow: 512 },
    medium: { dpr: 1.25, shadow: 1024 },
    high: { dpr: 1.5, shadow: 1024 },
  }

  const SKIN = ["#f2c7a5", "#e8b48a", "#c98d62", "#8d5a3b", "#f5d6bf"]
  const HAIR = ["#2b2118", "#5a3825", "#a0522d", "#1f2937", "#d4a24c", "#7c2d12", "#111111", "#c2410c"]
  const PANTS = ["#334155", "#1e3a8a", "#374151", "#3f3f46", "#78350f"]
  const SHOES = ["#111827", "#1f2937", "#292524"]

  function AgentOfficeScene3D(canvas, opts) {
    if (!(this instanceof AgentOfficeScene3D)) return new AgentOfficeScene3D(canvas, opts)
    const o = opts && typeof opts === "object" ? opts : {}
    this.version = VERSION
    this.canvas = canvas && typeof canvas === "object" ? canvas : null
    this.id = THEMES[o.scene] ? o.scene : "office"
    this.theme = themeFor(this.id)
    this.quality = QUALITIES[o.quality] ? o.quality : "high"
    this.dprCap = Math.min(1.5, Math.max(1, Number(o.dprCap) || 1.5))
    this.lightingMode = o.lightingMode === "on" || o.lightingMode === "off" ? o.lightingMode : "auto"
    this._previewHour = null
    this._forcedDate = o.now instanceof Date ? o.now : null
    this.timeInfo = timeOfDay(this._forcedDate || new Date())
    this._lampFactor = computeLampFactor(this.timeInfo.hour, this.lightingMode)
    this._diyItems = Array.isArray(o.diyItems) ? o.diyItems.slice() : []
    this.avatarGlbUrl = typeof o.avatarGlbUrl === "string" && o.avatarGlbUrl.trim() ? o.avatarGlbUrl.trim() : null
    this._diyGeo = new Set()
    this._diyMat = new Set()
    this._diyTex = new Set()
    this._diyAnimators = []
    this._diyLampFixtures = []
    this._lampFixtures = []
    this._wallClock = null
    this._pingpongState = null
    this._windowScenic = null
    this._deskScreens = []
    this._screenCursor = 0
    this._screenAcc = 0
    this._glbCache = new Map()
    this._glbPromiseCache = new Map()
    this._glbResolvedMap = new Map()
    this.available = false
    this.disposed = false
    this.error = null
    this.width = 0
    this.height = 0
    this.zoom = clampZoom(o.zoom == null ? 1.05 : o.zoom)
    this.azimuth = clamp(wrapAzimuth(o.azimuth == null ? 0.82 : o.azimuth), 0.12, Math.PI / 2 - 0.12)
    this.polar = clampPolar(o.polar == null ? 0.96 : o.polar)
    this.selected = null
    this.agents = []
    this._pending = Array.isArray(o.agents) ? o.agents : []
    this._map = new Map()
    this._taken = new Map() // spot id -> key
    this._listeners = []
    this._raf = null
    this._last = 0
    this._frameGeneration = 0
    this._timeAcc = 0
    this._anim = 0
    this._hidden = !!(global.document && global.document.hidden)
    this._enabled = true
    this._contextLost = false
    this._sharedGeo = new Set()
    this._sharedMat = new Set()
    this._envGeo = new Set()
    this._envMat = new Set()
    this._envTex = new Set()
    this._matCache = new Map()
    this._v = THREE ? new THREE.Vector3() : null
    this.onFrame = typeof o.onFrame === "function" ? o.onFrame : null
    this.dragged = false
    if (!this.canvas || !THREE || !THREE.WebGLRenderer) return
    try {
      this._init()
      this.available = true
      if (this._pending.length) this.setAgents(this._pending)
      this._start()
    } catch (err) {
      this.error = err instanceof Error ? err : new Error(String(err))
      this.available = false
      this.dispose()
    }
  }

  AgentOfficeScene3D.prototype._init = function () {
    const T = THREE
    const canvas = this.canvas
    if (typeof canvas.getContext !== "function") throw new Error("no canvas context")
    this.renderer = new T.WebGLRenderer({
      // Context antialiasing is fixed at creation; live quality changes DPR and shadows.
      canvas, antialias: true, alpha: false, powerPreference: "high-performance",
    })
    if (!this.renderer || !this.renderer.getContext || !this.renderer.getContext()) throw new Error("no WebGL context")
    this.available = true
    this.renderer.setPixelRatio(Math.min(this.dprCap, QUALITIES[this.quality].dpr, global.devicePixelRatio || 1))
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = T.PCFSoftShadowMap
    this.renderer.outputColorSpace = T.SRGBColorSpace
    this.renderer.toneMapping = T.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.08

    this.scene = new T.Scene()
    if (T.PMREMGenerator && global.THREE_RoomEnvironment) {
      try {
        this._pmrem = new T.PMREMGenerator(this.renderer)
        const roomEnv = new global.THREE_RoomEnvironment()
        this._envRT = this._pmrem.fromScene(roomEnv, 0.04)
        roomEnv.dispose()
        this.scene.environment = this._envRT.texture
        if ("environmentIntensity" in this.scene) this.scene.environmentIntensity = 0.52
      } catch (err) {
        /* ignore env fallback */
      }
    }
    this.workerGroup = new T.Group()
    this.workerGroup.name = "workers"
    this.scene.add(this.workerGroup)
    this.diyGroup = new T.Group()
    this.diyGroup.name = "diy-props"
    this.scene.add(this.diyGroup)
    this.camera = new T.OrthographicCamera(-8, 8, 5, -5, 0.1, 120)
    this.target = new T.Vector3(ROOM.w / 2, 0.75, ROOM.d / 2)
    this._buildSharedGeometry()
    this._workerBatches = new Map()
    this._workerMatrix = new T.Matrix4()
    this._workerInverse = new T.Matrix4()
    this._screenMat = null
    this._buildEnvironment()
    this.setCustomProps(this._diyItems)
    this._bind()
    this.resize()
    this.refreshTime(this._forcedDate || new Date())
    this._applyCamera()
  }

  AgentOfficeScene3D.prototype._buildSharedGeometry = function () {
    const T = THREE
    if (this._sharedGeo.size) return
    const add = (g) => { this._sharedGeo.add(g); return g }
    this.gBox = add(new T.BoxGeometry(1, 1, 1))
    this.gCyl = add(new T.CylinderGeometry(0.5, 0.5, 1, 16))
    this.gCone = add(new T.ConeGeometry(0.5, 1, 16))
    this.gSphere = add(new T.SphereGeometry(0.5, 16, 12))
    this.gIco = add(new T.IcosahedronGeometry(0.5, 0))
    this.gPlane = add(new T.PlaneGeometry(1, 1))
    this.gCircle = add(new T.CircleGeometry(0.5, 32))
    this.gTorus = add(new T.TorusGeometry(0.34, 0.025, 8, 28))
    this.gPyramid = add(new T.ConeGeometry(0.5, 1, 4))
    // sculpted 3D character geometries (rounded head, hair cap, capsules)
    this.gHeadSphere = add(new T.SphereGeometry(0.185, 28, 22))
    this.gHairCap = add(new T.SphereGeometry(0.198, 28, 18, 0, TAU, 0, Math.PI * 0.62))
    this.gCapsuleTorso = add(new T.CapsuleGeometry(0.165, 0.21, 10, 20))
    this.gCapsuleArm = add(new T.CapsuleGeometry(0.048, 0.21, 8, 14))
    this.gCapsuleLeg = add(new T.CapsuleGeometry(0.058, 0.25, 8, 14))
    this.gShoe = add(new T.CapsuleGeometry(0.064, 0.085, 8, 12))
  }

  const GLTF_TEX_SLOTS = [
    "map", "normalMap", "roughnessMap", "metalnessMap", "emissiveMap",
    "aoMap", "bumpMap", "alphaMap", "lightMap", "envMap",
  ]

  AgentOfficeScene3D.prototype._disposeObject3D = function (root, skipGeo, skipMat) {
    if (!root || typeof root.traverse !== "function") return
    const disposedTex = new Set()
    const disposedMat = new Set()
    const disposedGeo = new Set()
    root.traverse((obj) => {
      if (!obj) return
      if (obj.geometry && (!skipGeo || !skipGeo.has(obj.geometry)) && !disposedGeo.has(obj.geometry)) {
        disposedGeo.add(obj.geometry)
        try { obj.geometry.dispose() } catch (err) { /* noop */ }
      }
      const mats = Array.isArray(obj.material) ? obj.material : obj.material ? [obj.material] : []
      for (const mat of mats) {
        if (!mat || (skipMat && skipMat.has(mat)) || disposedMat.has(mat)) continue
        disposedMat.add(mat)
        for (const slot of GLTF_TEX_SLOTS) {
          const tex = mat[slot]
          if (tex && !disposedTex.has(tex) && (!this._envTex || !this._envTex.has(tex)) && (!this._diyTex || !this._diyTex.has(tex))) {
            disposedTex.add(tex)
            try { if (typeof tex.dispose === "function") tex.dispose() } catch (err) { /* noop */ }
          }
        }
        try { if (typeof mat.dispose === "function") mat.dispose() } catch (err) { /* noop */ }
      }
    })
  }

  AgentOfficeScene3D.prototype._teardown = function () {
    if (this._envRT) { try { this._envRT.dispose() } catch (err) { /* noop */ } this._envRT = null }
    if (this._pmrem) { try { this._pmrem.dispose() } catch (err) { /* noop */ } this._pmrem = null }
    if (this.renderer) {
      try { if (this.renderer.renderLists && typeof this.renderer.renderLists.dispose === "function") this.renderer.renderLists.dispose() } catch (err) { /* noop */ }
      try { this.renderer.dispose() } catch (err) { /* already gone */ }
      try { if (this.renderer.forceContextLoss) this.renderer.forceContextLoss() } catch (err) { /* noop */ }
      this.renderer = null
    }
    this.scene = null
    this.camera = null
  }

  AgentOfficeScene3D.prototype._mat = function (color, opts) {
    const o = opts || {}
    const hex = colorToHex(color, "#8a94a6")
    const rough = o.rough == null ? 0.82 : o.rough
    const metal = o.metal == null ? 0.02 : o.metal
    const emissive = o.emissive ? colorToHex(o.emissive, hex) : null
    const key = [hex, rough, metal, emissive || "", o.ei == null ? 1 : o.ei, o.opacity == null ? 1 : o.opacity].join("|")
    let m = this._matCache.get(key)
    if (!m) {
      m = new THREE.MeshStandardMaterial({
        color: hex, roughness: rough, metalness: metal,
        emissive: emissive || 0x000000, emissiveIntensity: o.ei == null ? 1 : o.ei,
        transparent: o.opacity != null && o.opacity < 1,
        opacity: o.opacity == null ? 1 : o.opacity,
      })
      this._matCache.set(key, m)
      this._sharedMat.add(m)
    }
    return m
  }

  AgentOfficeScene3D.prototype._mesh = function (parent, geo, color, opts) {
    const o = opts || {}
    const m = o.mat || this._mat(color, o)
    const mesh = new THREE.Mesh(geo, m)
    mesh.position.set(o.x || 0, o.y || 0, o.z || 0)
    mesh.scale.set(o.sx || 1, o.sy || 1, o.sz || 1)
    mesh.rotation.set(o.rx || 0, o.ry || 0, o.rz || 0)
    mesh.castShadow = o.cast !== false
    mesh.receiveShadow = o.receive !== false
    if (o.name) mesh.name = o.name
    parent.add(mesh)
    return mesh
  }

  AgentOfficeScene3D.prototype._box = function (parent, color, x, y, z, w, h, d, o) {
    return this._mesh(parent, this.gBox, color, Object.assign({ x, y, z, sx: w, sy: h, sz: d }, o || {}))
  }
  AgentOfficeScene3D.prototype._cyl = function (parent, color, x, y, z, r, h, o) {
    return this._mesh(parent, this.gCyl, color, Object.assign({ x, y, z, sx: r * 2, sy: h, sz: r * 2 }, o || {}))
  }
  AgentOfficeScene3D.prototype._cone = function (parent, color, x, y, z, r, h, o) {
    return this._mesh(parent, this.gCone, color, Object.assign({ x, y, z, sx: r * 2, sy: h, sz: r * 2 }, o || {}))
  }
  AgentOfficeScene3D.prototype._sphere = function (parent, color, x, y, z, r, o) {
    return this._mesh(parent, this.gSphere, color, Object.assign({ x, y, z, sx: r * 2, sy: r * 2, sz: r * 2 }, o || {}))
  }
  AgentOfficeScene3D.prototype._ico = function (parent, color, x, y, z, r, o) {
    return this._mesh(parent, this.gIco, color, Object.assign({ x, y, z, sx: r * 2, sy: r * 2, sz: r * 2 }, o || {}))
  }

  AgentOfficeScene3D.prototype._canvas = function (w, h, draw) {
    if (typeof document === "undefined" || !document.createElement) return null
    const c = document.createElement("canvas")
    c.width = w
    c.height = h
    const ctx = c.getContext("2d")
    if (!ctx) return null
    try { draw(ctx, w, h) } catch (err) { /* a texture is optional */ }
    return c
  }

  AgentOfficeScene3D.prototype._texture = function (w, h, draw, repeat) {
    if (!THREE || typeof document === "undefined") return null
    const c = this._canvas(w, h, draw)
    if (!c) return null
    const tex = new THREE.CanvasTexture(c)
    tex.colorSpace = THREE.SRGBColorSpace
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping
    if (repeat) tex.repeat.set(repeat[0], repeat[1])
    tex.needsUpdate = true
    this._envTex.add(tex)
    return tex
  }

  AgentOfficeScene3D.prototype._envMaterial = function (opts) {
    const m = new THREE.MeshStandardMaterial(opts)
    this._envMat.add(m)
    return m
  }

  /**
   * 缓存并加载本地 CC0 .glb 资源，避免多个同款家具重复发起请求或解析
   */
  AgentOfficeScene3D.prototype._loadGlbTemplate = function (url) {
    if (!url || !global.THREE_GLTFLoader || !THREE) return Promise.resolve(null)
    let p = this._glbPromiseCache.get(url)
    if (!p) {
      p = new Promise((resolve) => {
        try {
          const loader = new global.THREE_GLTFLoader()
          loader.load(
            url,
            (gltf) => {
              if (gltf && gltf.scene) {
                if (this.disposed) {
                  this._disposeObject3D(gltf.scene, this._sharedGeo, this._sharedMat)
                  resolve(null)
                  return
                }
                gltf.scene.traverse((n) => {
                  if (n.isMesh && n.material && typeof n.material.roughness === "number" && n.material.metalness < 0.2) {
                    n.material.roughness = Math.max(0.42, n.material.roughness)
                  }
                })
                if (this._glbResolvedMap) this._glbResolvedMap.set(url, gltf)
              }
              resolve(gltf || null)
            },
            undefined,
            () => resolve(null)
          )
        } catch (err) {
          resolve(null)
        }
      })
      this._glbPromiseCache.set(url, p)
    }
    return p
  }

  /**
   * 放置并归一化 Kenney CC0 / 混元 3D 家具模型：先按局部坐标系缩放，再应用旋转与对齐 XZ 居中、底部贴齐目标 Y
   */
  AgentOfficeScene3D.prototype._placeGlbFurniture = function (parent, url, opts) {
    const o = opts || {}
    const buildGen = this._envGen
    this._loadGlbTemplate(url).then((gltf) => {
      if (this.disposed || buildGen !== this._envGen || !parent || !parent.parent) return
      if (!gltf || !gltf.scene) return
      const model = gltf.scene.clone(true)
      const holder = new THREE.Group()
      holder.add(model)
      holder.updateMatrixWorld(true)

      const box = new THREE.Box3().setFromObject(model)
      const size = new THREE.Vector3()
      box.getSize(size)
      if (size.x < 1e-4 || size.y < 1e-4 || size.z < 1e-4) return

      if (o.uniform) {
        const refScale = o.targetH
          ? o.targetH / size.y
          : o.targetW
            ? o.targetW / size.x
            : o.targetD
              ? o.targetD / size.z
              : 1
        model.scale.multiplyScalar(refScale)
      } else {
        model.scale.set(
          model.scale.x * (o.targetW ? o.targetW / size.x : 1),
          model.scale.y * (o.targetH ? o.targetH / size.y : 1),
          model.scale.z * (o.targetD ? o.targetD / size.z : 1)
        )
      }

      if (o.ry) model.rotation.y = o.ry
      if (o.rx) model.rotation.x = o.rx
      if (o.rz) model.rotation.z = o.rz
      holder.updateMatrixWorld(true)

      const scaledBox = new THREE.Box3().setFromObject(model)
      const center = new THREE.Vector3()
      scaledBox.getCenter(center)
      model.position.x += (o.x || 0) - center.x
      model.position.y += (o.y || 0) - scaledBox.min.y
      model.position.z += (o.z || 0) - center.z

      model.traverse((n) => {
        if (n.isMesh) {
          n.castShadow = o.cast !== false
          n.receiveShadow = o.receive !== false
        }
      })

      parent.add(holder)
      if (o.fallbackGroup) o.fallbackGroup.visible = false
      if (typeof o.onPlaced === "function") o.onPlaced(holder, scaledBox)
    })
  }

  // ---------------------------------------------------------------------
  // environment: floor, walls, windows, lights, furniture and prop themes
  // ---------------------------------------------------------------------

  AgentOfficeScene3D.prototype._buildEnvironment = function () {
    const T = THREE
    this._envGen = (this._envGen || 0) + 1
    if (this.env) {
      this.scene.remove(this.env)
      this._disposeEnv()
    }
    const theme = this.theme
    const env = new T.Group()
    env.name = "environment"
    this.env = env
    this.scene.add(env)
    this._textures = {}
    this._decorations = []
    this._screenMat = null
    this._windowMats = []
    this._lampFixtures = []
    this._wallClock = null
    this._pingpongState = null
    this._windowScenic = null
    this._deskScreens = []
    this._screenCursor = 0
    this._screenAcc = 0
    this._lights = {}

    this._buildRoom(env, theme)
    this._buildWindows(env, theme)
    this._buildDesks(env, theme)
    this._buildSofa(env, theme)
    this._buildBaseProps(env, theme)
    const seen = new Set()
    for (const prop of (theme.props || [])) {
      if (seen.has(prop)) continue
      seen.add(prop)
      const fn = this._propBuilders[prop]
      if (fn) {
        const props = new T.Group()
        props.name = "props:" + prop
        env.add(props)
        fn.call(this, props, theme)
        // These fixtures already occupy the reserved furniture footprints.
        if (!["coffee", "pingpong", "bookshelf", "arcade", "whiteboard", "banners"].includes(prop)) {
          for (const object of props.children) this._placeDecoration(object)
        }
      }
    }
    this._buildLights(env, theme)
    this._applyTime()
  }

  // Decorations use the same reserved seats and aisles in every theme. Keep
  // their body-height footprint clear instead of adding invisible obstructions
  // to routes that workers already follow.
  AgentOfficeScene3D.prototype._placeDecoration = function (object) {
    this.env.updateMatrixWorld(true)
    const bounds = new THREE.Box3()
    object.traverse((mesh) => {
      if (!mesh.isMesh) return
      const b = new THREE.Box3().setFromObject(mesh)
      if (b.max.y > 0.06 && b.min.y < 1.7) bounds.union(b)
    })
    if (bounds.isEmpty()) return
    const original = object.position.clone()
    const cx = (bounds.min.x + bounds.max.x) / 2
    const cz = (bounds.min.z + bounds.max.z) / 2
    const halfX = (bounds.max.x - bounds.min.x) / 2
    const halfZ = (bounds.max.z - bounds.min.z) / 2
    const overlaps = (a, b, pad) => a[0] < b[2] + pad && a[2] > b[0] - pad && a[1] < b[3] + pad && a[3] > b[1] - pad
    const clear = (b) => {
      if (b[0] < 0.3 || b[1] < 0.3 || b[2] > ROOM.w - 0.3 || b[3] > ROOM.d - 0.3) return false
      for (const f of BLOCKERS) if (overlaps(b, [f[0], f[1], f[0] + f[2], f[1] + f[3]], 0.12)) return false
      for (const f of this._decorations) if (overlaps(b, f, 0.12)) return false
      for (const pool of Object.values(SPOTS)) for (const spot of pool) {
        const route = spot.route
        for (let i = 0; i < route.length - 1; i++) {
          const a = route[i], c = route[i + 1]
          const n = Math.max(1, Math.ceil(Math.hypot(c[0] - a[0], c[1] - a[1]) / 0.15))
          for (let j = 0; j <= n; j++) {
            const x = a[0] + (c[0] - a[0]) * j / n, z = a[1] + (c[1] - a[1]) * j / n
            if (x > b[0] - 0.32 && x < b[2] + 0.32 && z > b[1] - 0.32 && z < b[3] + 0.32) return false
          }
        }
      }
      return true
    }
    const candidates = [[cx, cz]]
    for (let z = 0.6; z < ROOM.d - 0.5; z += 0.3) for (let x = 0.6; x < ROOM.w - 0.5; x += 0.3) candidates.push([x, z])
    candidates.sort((a, b) => Math.hypot(a[0] - cx, a[1] - cz) - Math.hypot(b[0] - cx, b[1] - cz))
    for (const scale of [1, 0.85, 0.7, 0.55]) for (const [x, z] of candidates) {
      const b = [x - halfX * scale, z - halfZ * scale, x + halfX * scale, z + halfZ * scale]
      if (!clear(b)) continue
      object.scale.multiplyScalar(scale)
      object.position.x = x + (original.x - cx) * scale
      object.position.z = z + (original.z - cz) * scale
      this._decorations.push(b)
      object.userData.decoration = true
      return
    }
    // An optional ornament may be omitted when no safe footprint remains.
    object.visible = false
  }

  AgentOfficeScene3D.prototype._disposeEnv = function () {
    if (this.env) {
      this.env.traverse((o) => {
        if (o && o.isLight && o.shadow && o.shadow.map) {
          try { o.shadow.map.dispose() } catch (err) { /* noop */ }
          o.shadow.map = null
        }
      })
    }
    for (const g of this._envGeo) { try { g.dispose() } catch (err) { /* noop */ } }
    for (const m of this._envMat) { try { m.dispose() } catch (err) { /* noop */ } }
    for (const t of this._envTex) { try { t.dispose() } catch (err) { /* noop */ } }
    this._envGeo.clear()
    this._envMat.clear()
    this._envTex.clear()
    this._windowScenic = null
    this._deskScreens = []
    this._screenCursor = 0
    this._screenAcc = 0
  }

  AgentOfficeScene3D.prototype._buildRoom = function (env, theme) {
    const T = THREE
    const g = new T.Group()
    env.add(g)
    // floor slab and a procedurally textured top
    this._box(g, darken(theme.floor, 0.35), ROOM.w / 2, -0.16, ROOM.d / 2, ROOM.w, 0.3, ROOM.d, { receive: true })
    const rand = mulberry32(hashKey(theme.id + "-floor"))
    const tex = this._texture(512, 512, (ctx, w, h) => {
      ctx.fillStyle = theme.floor
      ctx.fillRect(0, 0, w, h)
      const style = theme.floorStyle
      if (style === "wood") {
        for (let y = 0; y < h; y += 32) {
          ctx.fillStyle = rand() > 0.5 ? lighten(theme.floor, 0.06) : darken(theme.floor, 0.06)
          ctx.fillRect(0, y, w, 30)
          // subtle wood grain fibers
          for (let gline = 0; gline < 4; gline++) {
            ctx.strokeStyle = rand() > 0.5 ? "rgba(255,245,230,.08)" : "rgba(45,25,10,.12)"
            ctx.lineWidth = 1
            const gy = y + 5 + gline * 6 + rand() * 3
            ctx.beginPath(); ctx.moveTo(0, gy); ctx.bezierCurveTo(w * 0.33, gy + (rand() - 0.5) * 4, w * 0.66, gy + (rand() - 0.5) * 4, w, gy); ctx.stroke()
          }
          ctx.strokeStyle = "rgba(50,30,15,.3)"
          ctx.lineWidth = 2
          ctx.beginPath(); ctx.moveTo(0, y + 31); ctx.lineTo(w, y + 31); ctx.stroke()
          for (let split = 0; split < 2; split++) {
            const off = Math.floor(((y / 32) * 97 + split * 256 + rand() * 80) % w)
            ctx.beginPath(); ctx.moveTo(off, y); ctx.lineTo(off, y + 31); ctx.stroke()
          }
        }
      } else if (style === "tile" || style === "stone") {
        ctx.strokeStyle = style === "stone" ? "rgba(25,28,30,.42)" : "rgba(50,40,30,.28)"
        ctx.lineWidth = 3
        for (let i = 0; i <= 8; i++) {
          ctx.beginPath(); ctx.moveTo(i * 64, 0); ctx.lineTo(i * 64, h); ctx.stroke()
          ctx.beginPath(); ctx.moveTo(0, i * 64); ctx.lineTo(w, i * 64); ctx.stroke()
        }
        for (let i = 0; i < 28; i++) {
          ctx.fillStyle = rand() > 0.5 ? "rgba(255,255,255,.05)" : "rgba(0,0,0,.06)"
          ctx.fillRect(rand() * w, rand() * h, 30 + rand() * 50, 24 + rand() * 40)
        }
      } else if (style === "metal") {
        ctx.fillStyle = darken(theme.floor, 0.12)
        ctx.fillRect(0, 0, w, h)
        for (let y = 0; y < h; y += 64) for (let x = 0; x < w; x += 64) {
          ctx.fillStyle = (x / 64 + y / 64) % 2 ? lighten(theme.floor, 0.06) : theme.floor
          ctx.fillRect(x + 2, y + 2, 60, 60)
          ctx.fillStyle = "rgba(180,230,255,.35)"
          ctx.fillRect(x + 6, y + 6, 48, 2)
          ctx.beginPath(); ctx.arc(x + 10, y + 54, 2, 0, TAU); ctx.fill()
        }
      } else if (style === "plank") {
        for (let y = 0; y < h; y += 24) {
          ctx.fillStyle = rand() > 0.5 ? lighten(theme.floor, 0.07) : darken(theme.floor, 0.08)
          ctx.fillRect(0, y, w, 21)
          ctx.fillStyle = "rgba(20,10,0,.35)"
          ctx.fillRect(0, y + 21, w, 3)
          ctx.fillRect(rand() * w, y, 3, 21)
        }
      } else {
        for (let i = 0; i < 360; i++) {
          ctx.fillStyle = rand() > 0.5 ? "rgba(255,255,255,.04)" : "rgba(0,0,0,.07)"
          ctx.fillRect(rand() * w, rand() * h, 2 + rand() * 5, 2 + rand() * 4)
        }
      }
    }, [4, 3])
    if (tex) {
      const m = this._envMaterial({ map: tex, roughness: 0.72, metalness: theme.floorStyle === "metal" ? 0.35 : 0.06, color: "#ffffff" })
      const floorGeo = new T.PlaneGeometry(ROOM.w, ROOM.d)
      this._envGeo.add(floorGeo)
      const floor = new T.Mesh(floorGeo, m)
      floor.rotation.x = -Math.PI / 2
      floor.position.set(ROOM.w / 2, 0.005, ROOM.d / 2)
      floor.receiveShadow = true
      g.add(floor)
      this._floorMat = m
    } else {
      this._box(g, theme.floor, ROOM.w / 2, 0.01, ROOM.d / 2, ROOM.w, 0.02, ROOM.d, { receive: true })
    }

    // two far walls (north and west) and wainscot dado trim
    this._box(g, theme.wall, ROOM.w / 2, ROOM.wall / 2, -0.12, ROOM.w + 0.3, ROOM.wall, 0.24, { cast: false })
    this._box(g, theme.wall, -0.12, ROOM.wall / 2, ROOM.d / 2, 0.24, ROOM.wall, ROOM.d, { cast: false })
    this._box(g, darken(theme.wall, 0.08), ROOM.w / 2, 0.45, 0.005, ROOM.w, 0.9, 0.03, { cast: false })
    this._box(g, darken(theme.wall, 0.08), 0.005, 0.45, ROOM.d / 2, 0.03, 0.9, ROOM.d, { cast: false })
    this._box(g, theme.trim, ROOM.w / 2, 0.91, 0.015, ROOM.w, 0.05, 0.05, { cast: false })
    this._box(g, theme.trim, 0.015, 0.91, ROOM.d / 2, 0.05, 0.05, ROOM.d, { cast: false })
    this._box(g, theme.trim, ROOM.w / 2, 0.09, -0.01, ROOM.w, 0.18, 0.08, { cast: false })
    this._box(g, theme.trim, 0.01, 0.09, ROOM.d / 2, 0.08, 0.18, ROOM.d, { cast: false })
    this._box(g, theme.trim, ROOM.w / 2, ROOM.wall - 0.08, -0.01, ROOM.w, 0.16, 0.07, { cast: false })
    this._box(g, theme.trim, 0.01, ROOM.wall - 0.08, ROOM.d / 2, 0.07, 0.16, ROOM.d, { cast: false })
    // low ledges on the open sides, so props have a base
    this._box(g, darken(theme.wall, 0.12), ROOM.w / 2, 0.16, ROOM.d + 0.06, ROOM.w, 0.32, 0.12, { cast: false })
    this._box(g, darken(theme.wall, 0.12), ROOM.w + 0.06, 0.16, ROOM.d / 2, 0.12, 0.32, ROOM.d, { cast: false })
    // door on the west wall, at the entry point
    const door = new T.Group()
    door.position.set(0.02, 0, DOOR[1])
    g.add(door)
    this._box(door, theme.trim, 0, 1.1, 0, 0.07, 2.2, 1.0)
    this._box(door, darken(theme.accent, 0.2), 0.05, 1.06, 0, 0.05, 2.0, 0.84)
    this._sphere(door, theme.accent, 0.1, 1.0, 0.3, 0.045, { cast: false })
    this._box(door, theme.accent, 0.1, 2.22, 0, 0.18, 0.1, 1.14, { cast: false })
    // a soft skirting shadow line
    this._box(g, darken(theme.wall, 0.3), ROOM.w / 2, 0.02, 0.02, ROOM.w, 0.04, 0.03, { cast: false })
  }

  AgentOfficeScene3D.prototype._createWindowScenicData = function () {
    const W = 768, H = 256
    const rand = mulberry32(202607)

    const clouds = []
    for (let i = 0; i < 7; i++) {
      const cx = 42 + i * 108 + (rand() - 0.5) * 32
      const cy = 44 + (i % 3) * 18 + (rand() - 0.5) * 12
      const s = 0.78 + rand() * 0.48
      clouds.push({ cx, cy, s })
    }

    const stars = []
    for (let i = 0; i < 75; i++) {
      stars.push({
        x: rand() * W,
        y: 6 + rand() * 118,
        r: 0.7 + rand() * 1.4,
        alpha: 0.45 + rand() * 0.55,
      })
    }

    const farBuildings = []
    let fx = -6
    while (fx < W + 16) {
      const bw = 24 + Math.floor(rand() * 26)
      const bh = 68 + Math.floor(rand() * 88)
      const roof = rand() < 0.25 ? "spire" : rand() < 0.55 ? "step" : "flat"
      farBuildings.push({
        x: fx,
        w: bw,
        h: bh,
        roof,
        tone: rand(),
        hasBeacon: bh > 132,
      })
      fx += bw + 2 + Math.floor(rand() * 6)
    }

    const nearBuildings = []
    let nx = 4
    const litPalette = ["#fde68a", "#fef3c7", "#fbbf24", "#7dd3fc", "#fed7aa"]
    while (nx < W + 10) {
      const bw = 30 + Math.floor(rand() * 30)
      const bh = 58 + Math.floor(rand() * 86)
      const cols = Math.max(2, Math.floor((bw - 8) / 7))
      const rows = Math.max(4, Math.floor((bh - 16) / 9))
      const winLit = []
      const winColors = []
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          winLit.push(rand() < 0.56)
          winColors.push(litPalette[Math.floor(rand() * litPalette.length)])
        }
      }
      nearBuildings.push({
        x: nx,
        w: bw,
        h: bh,
        roof: rand() < 0.3 ? "crown" : "flat",
        tone: rand(),
        cols,
        rows,
        winLit,
        winColors,
        hasCrownGlow: bh > 110 && rand() < 0.65,
      })
      nx += bw + 4 + Math.floor(rand() * 8)
    }

    const trees = []
    for (let tx = 0; tx < W + 24; tx += 18) {
      trees.push({
        x: tx + (rand() - 0.5) * 6,
        r: 12 + rand() * 11,
        shade: rand(),
      })
    }

    return { W, H, clouds, stars, farBuildings, nearBuildings, trees }
  }

  AgentOfficeScene3D.prototype._renderWindowPanorama = function (info, theme) {
    const scenic = this._windowScenic
    if (!scenic || !scenic.ctx || !info) return
    const themeId = (theme && theme.id) || this.id || "studio"
    const hour = Number(info.hour != null ? info.hour : 12)
    if (scenic.lastHour != null && Math.abs(hour - scenic.lastHour) < 0.03 && scenic.lastThemeId === themeId) {
      return
    }
    scenic.lastHour = hour
    scenic.lastThemeId = themeId

    const ctx = scenic.ctx
    const { W, H, clouds, stars, farBuildings, nearBuildings, trees } = scenic.data
    const day = clamp(info.dayFactor != null ? info.dayFactor : 0.85, 0, 1)
    const nightFactor = clamp((0.55 - day) / 0.48, 0, 1)
    const dawnGlow = Math.exp(-Math.pow((hour - 6.6) / 1.15, 2))
    const duskGlow = Math.exp(-Math.pow((hour - 18.4) / 1.25, 2))
    const duskFactor = clamp(Math.max(dawnGlow, duskGlow), 0, 1)

    // 1. 同一套全景：按昼/昏/夜混合天空渐变
    const skyTop = mixColor(mixColor("#070d20", "#5fa8e8", day), "#3b4b8a", duskFactor * 0.72)
    const skyMid = mixColor(mixColor("#101c3b", "#a7d5f9", day), "#d97a6c", duskFactor * 0.68)
    const skyBot = mixColor(mixColor("#1c2c52", "#e6f4ff", day), "#ffd08a", duskFactor * 0.78)
    const skyGrad = ctx.createLinearGradient(0, 0, 0, H)
    skyGrad.addColorStop(0, skyTop)
    skyGrad.addColorStop(0.58, skyMid)
    skyGrad.addColorStop(1, skyBot)
    ctx.fillStyle = skyGrad
    ctx.fillRect(0, 0, W, H)

    // 2. 白天柔和日光光晕 / 夜晚繁星与奶油弯月
    if (day > 0.35 && nightFactor < 0.5) {
      const sunX = W * 0.16 + clamp((hour - 6) / 12, 0, 1) * W * 0.68
      const sunY = 48 + (1 - day) * 44
      const sg = ctx.createRadialGradient(sunX, sunY, 4, sunX, sunY, 76)
      sg.addColorStop(0, "rgba(255, 251, 235, 0.75)")
      sg.addColorStop(0.4, "rgba(254, 243, 199, 0.28)")
      sg.addColorStop(1, "rgba(255, 255, 255, 0)")
      ctx.fillStyle = sg
      ctx.fillRect(0, 0, W, H)
    }

    if (nightFactor > 0.08) {
      for (const st of stars) {
        ctx.fillStyle = "rgba(241, 245, 249, " + (st.alpha * nightFactor).toFixed(3) + ")"
        ctx.beginPath()
        ctx.arc(st.x, st.y, st.r, 0, TAU)
        ctx.fill()
      }
      // 右上角弯月与柔和月晕
      const mx = W * 0.82, my = 44
      const mg = ctx.createRadialGradient(mx, my, 4, mx, my, 36)
      mg.addColorStop(0, "rgba(254, 249, 195, " + (0.42 * nightFactor).toFixed(3) + ")")
      mg.addColorStop(1, "rgba(254, 249, 195, 0)")
      ctx.fillStyle = mg
      ctx.fillRect(mx - 40, my - 40, 80, 80)
      ctx.fillStyle = "rgba(254, 249, 195, " + (0.95 * nightFactor).toFixed(3) + ")"
      ctx.beginPath(); ctx.arc(mx, my, 13, 0, TAU); ctx.fill()
      ctx.fillStyle = skyTop
      ctx.beginPath(); ctx.arc(mx + 5.5, my - 3.5, 11.5, 0, TAU); ctx.fill()
    }

    // 3. 层次白云（白天洁白蓬松、黄昏染暖、夜晚极薄淡隐）
    const cloudAlpha = clamp(0.84 * day + 0.16 * duskFactor + 0.08, 0, 0.9) * (1 - nightFactor * 0.78)
    if (cloudAlpha > 0.04) {
      const cloudCol = duskFactor > 0.35
        ? mixColor("#ffffff", "#fed7aa", duskFactor * 0.75)
        : mixColor("#94a3b8", "#ffffff", day)
      ctx.save()
      ctx.globalAlpha = cloudAlpha
      ctx.fillStyle = cloudCol
      for (const cl of clouds) {
        const s = cl.s
        ctx.beginPath()
        ctx.arc(cl.cx, cl.cy, 15 * s, 0, TAU)
        ctx.arc(cl.cx - 14 * s, cl.cy + 4 * s, 11 * s, 0, TAU)
        ctx.arc(cl.cx + 15 * s, cl.cy + 3 * s, 12 * s, 0, TAU)
        ctx.arc(cl.cx + 4 * s, cl.cy - 6 * s, 12 * s, 0, TAU)
        ctx.fill()
      }
      ctx.restore()
    }

    // 4. 远景连绵山峦（同一轮廓）
    const hillFar = mixColor(mixColor("#121e38", "#9cc2e6", day), "#7c5c7e", duskFactor * 0.55)
    ctx.fillStyle = hillFar
    ctx.beginPath()
    ctx.moveTo(0, H)
    for (let x = 0; x <= W; x += 24) {
      const y = H - 72 - Math.sin(x * 0.009) * 18 - Math.cos(x * 0.021) * 9
      ctx.lineTo(x, y)
    }
    ctx.lineTo(W, H)
    ctx.closePath()
    ctx.fill()

    // 5. 同一批远景写字楼群（白天浅蓝银灰无灯光，夜晚转深蓝轮廓并亮暖灯）
    for (const b of farBuildings) {
      const dayCol = mixColor("#94adc9", "#cbd9ea", b.tone)
      const nightCol = mixColor("#111b33", "#1e2947", b.tone)
      const bodyCol = mixColor(mixColor(nightCol, dayCol, day), "#5e4b6d", duskFactor * 0.38)
      const by = H - b.h
      ctx.fillStyle = bodyCol
      ctx.fillRect(b.x, by, b.w, b.h)
      if (b.roof === "step") {
        ctx.fillRect(b.x + 4, by - 8, Math.max(6, b.w - 8), 8)
      } else if (b.roof === "spire") {
        ctx.fillRect(b.x + b.w * 0.45, by - 16, 2, 16)
        if (nightFactor > 0.15 && b.hasBeacon) {
          ctx.fillStyle = "rgba(248, 113, 113, " + (0.9 * nightFactor).toFixed(3) + ")"
          ctx.beginPath(); ctx.arc(b.x + b.w * 0.45 + 1, by - 17, 1.8, 0, TAU); ctx.fill()
        }
      }
    }

    // 6. 同一批近景城市建筑群（白天透亮窗格反光，夜晚万家灯火与楼顶暖光灯带）
    for (const b of nearBuildings) {
      const dayCol = mixColor("#748eab", "#b5c6d9", b.tone)
      const nightCol = mixColor("#0b1326", "#17223b", b.tone)
      const bodyCol = mixColor(mixColor(nightCol, dayCol, day), "#4d3f5e", duskFactor * 0.35)
      const sideCol = darken(bodyCol, 0.16)
      const by = H - b.h
      ctx.fillStyle = bodyCol
      ctx.fillRect(b.x, by, b.w, b.h)
      ctx.fillStyle = sideCol
      ctx.fillRect(b.x + b.w - 4, by, 4, b.h)
      if (b.roof === "crown") {
        ctx.fillStyle = darken(bodyCol, 0.08)
        ctx.fillRect(b.x + 3, by - 6, b.w - 6, 6)
      }

      // 夜晚楼顶泛光灯带
      if (nightFactor > 0.1 && b.hasCrownGlow) {
        ctx.fillStyle = "rgba(253, 224, 71, " + (0.45 * nightFactor).toFixed(3) + ")"
        ctx.fillRect(b.x + 2, by + 2, b.w - 6, 2)
      }

      // 建筑立面窗格：白天是自然浅蓝反光，夜晚依据 nightFactor 点亮暖黄/淡青灯光
      const padX = 4, padTop = 8
      const stepX = (b.w - padX * 2 - 2) / b.cols
      const stepY = 8.5
      let wi = 0
      for (let r = 0; r < b.rows; r++) {
        const wy = by + padTop + r * stepY
        if (wy > H - 22) break
        for (let c = 0; c < b.cols; c++) {
          const wx = b.x + padX + c * stepX
          const lit = b.winLit[wi]
          const litCol = b.winColors[wi]
          wi++
          if (nightFactor > 0.06 && lit) {
            ctx.save()
            ctx.globalAlpha = clamp(nightFactor * 0.92, 0, 1)
            ctx.fillStyle = litCol
            ctx.fillRect(wx, wy, Math.max(2.5, stepX - 2.5), 4.5)
            ctx.restore()
          } else {
            // 白天正常玻璃反光 / 夜晚未开灯暗窗
            ctx.fillStyle = nightFactor > 0.5
              ? "rgba(30, 41, 59, 0.65)"
              : "rgba(224, 242, 254, " + (0.42 * day + 0.15).toFixed(3) + ")"
            ctx.fillRect(wx, wy, Math.max(2.5, stepX - 2.5), 4.5)
          }
        }
      }
    }

    // 7. 夜晚大道远景路灯与车流微光（白天不显示）
    if (nightFactor > 0.12) {
      ctx.save()
      ctx.globalAlpha = nightFactor * 0.85
      for (let lx = 12; lx < W; lx += 28) {
        ctx.fillStyle = lx % 56 === 12 ? "#fde047" : "#fb923c"
        ctx.beginPath(); ctx.arc(lx, H - 18, 2.1, 0, TAU); ctx.fill()
      }
      ctx.restore()
    }

    // 8. 底部近景公园树冠（白天翠绿，夜晚深墨绿）
    for (const tr of trees) {
      const dayGreen = mixColor("#3c8c58", "#58b373", tr.shade)
      const nightGreen = mixColor("#0c1d18", "#162d24", tr.shade)
      ctx.fillStyle = mixColor(nightGreen, dayGreen, day)
      ctx.beginPath()
      ctx.arc(tr.x, H - 4, tr.r, 0, TAU)
      ctx.fill()
    }

    if (scenic.tex) scenic.tex.needsUpdate = true
  }

  AgentOfficeScene3D.prototype._buildWindows = function (env, theme) {
    let winTex = null
    if (global.document && typeof global.document.createElement === "function" && THREE) {
      const data = this._createWindowScenicData()
      const canvas = global.document.createElement("canvas")
      canvas.width = data.W
      canvas.height = data.H
      const ctx = canvas.getContext ? canvas.getContext("2d") : null
      if (ctx) {
        const tex = new THREE.CanvasTexture(canvas)
        if ("colorSpace" in tex && THREE.SRGBColorSpace) tex.colorSpace = THREE.SRGBColorSpace
        tex.minFilter = THREE.LinearFilter
        tex.magFilter = THREE.LinearFilter
        this._envTex.add(tex)
        this._windowScenic = {
          canvas,
          ctx,
          tex,
          data,
          lastHour: null,
          lastThemeId: null,
        }
        winTex = tex
        this._renderWindowPanorama(this.timeInfo || timeOfDay(new Date()), theme)
      }
    }
    if (!winTex) {
      winTex = this._texture(256, 160, (ctx, w, h) => {
        const grad = ctx.createLinearGradient(0, 0, 0, h)
        grad.addColorStop(0, "#5fa8e8")
        grad.addColorStop(0.68, "#bae6fd")
        grad.addColorStop(1, "#e0f2fe")
        ctx.fillStyle = grad
        ctx.fillRect(0, 0, w, h)
      })
    }

    const slices = [
      [0.0, 0.3],
      [0.35, 0.65],
      [0.7, 1.0],
    ]
    for (let i = 0; i < 3; i++) {
      const x = 3.8 + i * 4.2
      const w = 2.1, h = 1.45, y = 1.75
      this._box(env, theme.trim, x, y, 0.06, w + 0.2, h + 0.2, 0.1, { cast: false })
      const mat = new THREE.MeshStandardMaterial({
        color: "#ffffff",
        emissive: "#ffffff",
        emissiveIntensity: 0.85,
        map: winTex || null,
        emissiveMap: winTex || null,
        roughness: 0.14,
        metalness: 0.05,
      })
      this._envMat.add(mat)
      this._windowMats.push(mat)
      const [u0, u1] = slices[i]
      const paneGeo = new THREE.PlaneGeometry(w, h)
      const uv = paneGeo.attributes && paneGeo.attributes.uv
      if (uv) {
        for (let vi = 0; vi < uv.count; vi++) {
          uv.setX(vi, u0 + uv.getX(vi) * (u1 - u0))
        }
        uv.needsUpdate = true
      }
      this._envGeo.add(paneGeo)
      this._mesh(env, paneGeo, null, { mat, x, y, z: 0.13, sx: 1, sy: 1 })
      // mullions
      this._box(env, theme.trim, x, y, 0.15, 0.06, h, 0.05, { cast: false })
      this._box(env, theme.trim, x, y, 0.15, w, 0.06, 0.05, { cast: false })
      this._box(env, theme.trim, x, y - h / 2 - 0.06, 0.2, w + 0.35, 0.12, 0.3, { cast: false })
      // curtains
      this._box(env, mixColor(theme.accent, theme.wall, 0.55), x - w / 2 - 0.2, y + 0.05, 0.17, 0.22, h + 0.45, 0.12, { cast: false })
      this._box(env, mixColor(theme.accent, theme.wall, 0.55), x + w / 2 + 0.2, y + 0.05, 0.17, 0.22, h + 0.45, 0.12, { cast: false })
    }
  }

  AgentOfficeScene3D.prototype._buildLights = function (env, theme) {
    const T = THREE
    const hemi = new T.HemisphereLight(theme.ambient, darken(theme.floor, 0.55), 0.62)
    env.add(hemi)
    const amb = new T.AmbientLight("#ffffff", 0.16)
    env.add(amb)
    const sun = new T.DirectionalLight("#fff4dc", 2.1)
    sun.position.set(ROOM.w * 0.55, 21, -9)
    sun.target.position.set(ROOM.w / 2, 0, ROOM.d / 2)
    sun.castShadow = true
    sun.shadow.bias = -0.0004
    sun.shadow.normalBias = 0.025
    sun.shadow.camera.left = -12
    sun.shadow.camera.right = 12
    sun.shadow.camera.top = 12
    sun.shadow.camera.bottom = -12
    sun.shadow.camera.near = 1
    sun.shadow.camera.far = 55
    env.add(sun)
    env.add(sun.target)
    this._setShadowQuality(sun)
    const points = []
    for (const [x, z] of [[5.4, 1.2], [10.8, 1.2], [12.3, 5.4], [3.2, 6.4], [13.2, 9.2]]) {
      const p = new T.PointLight(theme.ambient, 10, 10, 2)
      p.position.set(x, 2.75, z)
      p.castShadow = false
      env.add(p)
      points.push(p)
    }
    this._lights = { hemi, amb, sun, points }
  }

  AgentOfficeScene3D.prototype._setShadowQuality = function (sun) {
    const q = QUALITIES[this.quality] || QUALITIES.high
    sun = sun || (this._lights && this._lights.sun)
    if (!sun) return
    sun.shadow.mapSize.set(q.shadow, q.shadow)
    if (sun.shadow.map) {
      sun.shadow.map.dispose()
      sun.shadow.map = null
    }
  }

  AgentOfficeScene3D.prototype._getEffectiveDate = function (explicitDate) {
    if (explicitDate instanceof Date && !isNaN(explicitDate.getTime())) return explicitDate
    if (this._previewHour != null && isFinite(this._previewHour)) {
      const real = new Date()
      const h = ((Number(this._previewHour) % 24) + 24) % 24
      const wholeH = Math.floor(h)
      const mins = Math.floor((h - wholeH) * 60)
      return new Date(real.getFullYear(), real.getMonth(), real.getDate(), wholeH, mins, real.getSeconds())
    }
    return this._forcedDate || new Date()
  }

  AgentOfficeScene3D.prototype._updateClock = function (date) {
    const wc = this._wallClock
    if (!wc) return
    const d = this._getEffectiveDate(date)
    const sec = d.getSeconds() + d.getMilliseconds() / 1000
    const min = d.getMinutes() + sec / 60
    const hr = (d.getHours() % 12) + min / 60
    if (wc.secPivot) wc.secPivot.rotation.z = -(sec / 60) * TAU
    if (wc.minPivot) wc.minPivot.rotation.z = -(min / 60) * TAU
    if (wc.hourPivot) wc.hourPivot.rotation.z = -(hr / 12) * TAU
  }

  AgentOfficeScene3D.prototype._applyLampFixtures = function (lampFactor, theme, info) {
    const on = lampFactor > 0.05
    const warmLight = "#ffdca8"
    const offBulbColor = "#d1d5db"
    const applyFixture = (fx) => {
      if (!fx) return
      if (fx.bulbMat) {
        fx.bulbMat.color.set(on ? mixColor(offBulbColor, warmLight, lampFactor) : offBulbColor)
        fx.bulbMat.emissive.set(on ? warmLight : "#000000")
        fx.bulbMat.emissiveIntensity = (fx.maxBulbEi || 1.65) * lampFactor
      }
      if (fx.shadeMat) {
        fx.shadeMat.emissive.set(on ? (fx.shadeGlow || theme.accent) : "#000000")
        fx.shadeMat.emissiveIntensity = (fx.maxShadeEi || 0.42) * lampFactor
      }
    }
    for (const fx of this._lampFixtures || []) applyFixture(fx)
    for (const fx of this._diyLampFixtures || []) applyFixture(fx)
    if (this._wallClock && this._wallClock.faceMat) {
      this._wallClock.faceMat.emissive.set("#fef3c7")
      this._wallClock.faceMat.emissiveIntensity = 0.06 + lampFactor * 0.3
    }
    if (this._lights && this._lights.points) {
      for (const p of this._lights.points) {
        p.color.set(mixColor(theme.ambient, warmLight, 0.65))
        p.intensity = lampFactor * 11
      }
    }
  }

  AgentOfficeScene3D.prototype._applyTime = function () {
    if (!this.scene) return
    const theme = this.theme
    const d = this._getEffectiveDate()
    const info = this.timeInfo || timeOfDay(d)
    const day = info.dayFactor
    const lampFactor = computeLampFactor(info.hour, this.lightingMode)
    this._lampFactor = lampFactor
    const themeSkyDay = theme.skyDay || "#9ecdf7"
    const themeSkyNight = theme.skyNight || "#0b1224"
    let sky = mixColor(themeSkyNight, themeSkyDay, day)
    // keep a little scene identity: castles and graveyards stay darker
    if (theme.id === "graveyard") sky = darken(sky, 0.3)
    if (theme.id === "castle") sky = darken(sky, 0.12)
    this.scene.background = new THREE.Color(sky)
    if (this.scene.fog) this.scene.fog.color.set(sky)
    else this.scene.fog = new THREE.Fog(sky, 26, 52)
    if (this._lights) {
      const { hemi, amb, sun } = this._lights
      if (hemi) {
        hemi.color.set(mixColor(info.sky, theme.ambient, 0.5))
        hemi.groundColor.set(darken(theme.floor, 0.55))
        hemi.intensity = 0.32 + info.ambient * 0.72 + lampFactor * 0.18
      }
      if (amb) amb.intensity = 0.08 + info.ambient * 0.18 + lampFactor * 0.08
      if (sun) {
        sun.color.set(info.sun)
        sun.intensity = info.sunIntensity
        const angle = ((info.hour - 6) / 12) * Math.PI
        const y = Math.max(1.5, Math.sin(angle) * 23)
        sun.position.set(ROOM.w / 2 + Math.cos(angle) * 22, y, -10)
        sun.target.position.set(ROOM.w / 2, 0, ROOM.d / 2)
      }
    }
    this._applyLampFixtures(lampFactor, theme, info)
    this._updateClock(d)
    this._renderWindowPanorama(info, theme)
    const themeWindowDim = theme.id === "graveyard" ? 0.72 : 1.0
    const winColor = this._windowScenic ? "#ffffff" : mixColor(theme.windowNight || info.window, theme.windowDay || info.window, day)
    const winEi = this._windowScenic ? (0.82 + (1 - day) * 0.12) * themeWindowDim : (0.35 + (1 - day) * 0.55)
    for (const m of this._windowMats || []) {
      m.color.set(winColor)
      m.emissive.set(winColor)
      m.emissiveIntensity = winEi
    }
    if (this.renderer) {
      this.renderer.toneMappingExposure = theme.id === "graveyard" ? 1.18 : 1.08
    }
    return info
  }

  AgentOfficeScene3D.prototype.refreshTime = function (date) {
    if (date === null) {
      this._forcedDate = null
      this._previewHour = null
    } else if (date instanceof Date && !isNaN(date.getTime())) {
      this._forcedDate = date
    }
    const effective = this._getEffectiveDate()
    this.timeInfo = timeOfDay(effective)
    this._applyTime()
    return this.timeInfo
  }

  AgentOfficeScene3D.prototype.setLightingMode = function (mode) {
    this.lightingMode = mode === "on" || mode === "off" ? mode : "auto"
    this._applyTime()
    return this
  }

  AgentOfficeScene3D.prototype.setPreviewHour = function (hour) {
    this._previewHour = hour != null && isFinite(Number(hour)) ? Number(hour) : null
    if (this._previewHour == null) this._forcedDate = null
    this.refreshTime()
    return this
  }

  AgentOfficeScene3D.prototype.getLightingState = function () {
    const d = this._getEffectiveDate()
    const info = timeOfDay(d)
    const lampFactor = computeLampFactor(info.hour, this.lightingMode)
    return {
      hour: info.hour,
      timeText: formatClockHHMMSS(d),
      phase: info.phase,
      lampsOn: lampFactor > 0.05,
      lampFactor,
      mode: this.lightingMode,
    }
  }

  // ---- desks, chairs, monitors ---------------------------------------

  AgentOfficeScene3D.prototype._createCurvedScreenGeometry = function (width, height, curveDepth) {
    const geo = new THREE.PlaneGeometry(width, height, 14, 1)
    const pos = geo.attributes.position
    const halfW = Math.max(0.001, width / 2)
    for (let i = 0; i < pos.count; i++) {
      const u = pos.getX(i) / halfW
      pos.setZ(i, curveDepth * u * u)
    }
    pos.needsUpdate = true
    geo.computeVertexNormals()
    this._envGeo.add(geo)
    return geo
  }

  AgentOfficeScene3D.prototype._createDeskScreen = function (deskIdx, os) {
    const appsOffice = ["ide", "chart", "doc"]
    const appsGame = ["snake", "breakout", "tetris"]
    const rand = mulberry32(8191 + deskIdx * 131 + (os === "mac" ? 17 : 53))
    const initialMode = rand() < 0.65 ? "office" : "game"
    const appPool = initialMode === "office" ? appsOffice : appsGame
    const app = appPool[Math.floor(rand() * appPool.length)]

    // 初始化打砖块 4x7 阵列
    const bricks = []
    for (let r = 0; r < 4; r++) {
      const row = []
      for (let c = 0; c < 7; c++) row.push(1)
      bricks.push(row)
    }
    // 俄罗斯方块堆叠行缓存（8列 x 10行）
    const tetrisGrid = Array.from({ length: 10 }, (_, r) =>
      Array.from({ length: 8 }, (__, c) => (r >= 8 && ((c + deskIdx) % 3 !== 0) ? ((c + r) % 4) + 1 : 0))
    )

    const scr = {
      deskIdx,
      os,
      mode: initialMode,
      app,
      phase: rand() * 40,
      nextSwitchAt: 14 + rand() * 10,
      seed: 1000 + deskIdx * 97,
      canvas: null,
      ctx: null,
      tex: null,
      mat: null,
      snake: {
        body: [[6, 4], [5, 4], [4, 4], [3, 4]],
        dir: [1, 0],
        food: [10, 4],
        acc: 0,
      },
      ball: { x: 0.45 + rand() * 0.2, y: 0.65, vx: 0.55, vy: -0.62, padX: 0.5 },
      bricks,
      tetris: {
        grid: tetrisGrid,
        piece: { x: 3, y: 0, kind: (deskIdx % 5) + 1 },
        acc: 0,
      },
    }

    if (global.document && typeof global.document.createElement === "function") {
      const c = global.document.createElement("canvas")
      c.width = 256
      c.height = 128
      const ctx = c.getContext ? c.getContext("2d") : null
      if (ctx && THREE) {
        scr.canvas = c
        scr.ctx = ctx
        const tex = new THREE.CanvasTexture(c)
        if ("colorSpace" in tex && THREE.SRGBColorSpace) tex.colorSpace = THREE.SRGBColorSpace
        tex.minFilter = THREE.LinearFilter
        tex.magFilter = THREE.LinearFilter
        this._envTex.add(tex)
        scr.tex = tex
        const mat = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false })
        this._envMat.add(mat)
        scr.mat = mat
        this._renderDeskScreen(scr, 0, "14:30", 0)
      }
    }

    if (!scr.mat && THREE) {
      if (!this._textures.screen) this._textures.screen = this._makeScreenTexture()
      if (!this._screenMat) {
        this._screenMat = new THREE.MeshBasicMaterial({ map: this._textures.screen, toneMapped: false })
        this._envMat.add(this._screenMat)
      }
      scr.mat = this._screenMat
    }
    return scr
  }

  AgentOfficeScene3D.prototype._stepScreenApp = function (scr, dt) {
    scr.phase += dt
    if (scr.app === "snake") {
      const s = scr.snake
      s.acc += dt
      if (s.acc >= 0.22) {
        s.acc = 0
        const head = s.body[0]
        const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]]
        // 优先朝食物移动，同时避开墙壁与自身
        let bestDir = s.dir
        let bestDist = Infinity
        for (const [dx, dz] of dirs) {
          const nx = head[0] + dx, ny = head[1] + dz
          if (nx < 0 || nx >= 14 || ny < 0 || ny >= 7) continue
          if (s.body.some((seg, idx) => idx < s.body.length - 1 && seg[0] === nx && seg[1] === ny)) continue
          const dist = Math.abs(nx - s.food[0]) + Math.abs(ny - s.food[1])
          if (dist < bestDist) { bestDist = dist; bestDir = [dx, dz] }
        }
        s.dir = bestDir
        const nx = head[0] + bestDir[0], ny = head[1] + bestDir[1]
        if (nx < 0 || nx >= 14 || ny < 0 || ny >= 7 || s.body.some((seg) => seg[0] === nx && seg[1] === ny)) {
          s.body = [[6, 4], [5, 4], [4, 4], [3, 4]]
          s.food = [10, 2]
        } else {
          s.body.unshift([nx, ny])
          if (nx === s.food[0] && ny === s.food[1]) {
            if (s.body.length > 10) s.body.pop()
            s.food = [((nx * 7 + 5) % 12) + 1, ((ny * 5 + 3) % 5) + 1]
          } else {
            s.body.pop()
          }
        }
      }
    } else if (scr.app === "breakout") {
      const b = scr.ball
      const step = Math.min(0.08, dt)
      b.x += b.vx * step
      b.y += b.vy * step
      if (b.x <= 0.05) { b.x = 0.05; b.vx = Math.abs(b.vx) }
      if (b.x >= 0.95) { b.x = 0.95; b.vx = -Math.abs(b.vx) }
      if (b.y <= 0.06) { b.y = 0.06; b.vy = Math.abs(b.vy) }
      if (b.y >= 0.86) {
        b.y = 0.86
        b.vy = -Math.abs(b.vy)
        b.vx = Math.max(-0.85, Math.min(0.85, b.vx + (b.x - b.padX) * 0.45))
      }
      b.padX += (b.x - b.padX) * Math.min(1, step * 8)
      // 砖块区域 y ∈ [0.10, 0.42]
      if (b.y >= 0.10 && b.y <= 0.42) {
        const r = Math.min(3, Math.max(0, Math.floor((b.y - 0.10) / 0.08)))
        const c = Math.min(6, Math.max(0, Math.floor((b.x - 0.05) / (0.90 / 7))))
        if (scr.bricks[r] && scr.bricks[r][c]) {
          scr.bricks[r][c] = 0
          b.vy = -b.vy
        }
      }
      let alive = 0
      for (const row of scr.bricks) for (const cell of row) alive += cell
      if (alive === 0) {
        for (let r = 0; r < 4; r++) for (let c = 0; c < 7; c++) scr.bricks[r][c] = 1
      }
    } else if (scr.app === "tetris") {
      const t = scr.tetris
      t.acc += dt
      if (t.acc >= 0.28) {
        t.acc = 0
        const p = t.piece
        if (p.y + 1 >= 10 || (p.y + 1 >= 0 && t.grid[p.y + 1][p.x])) {
          if (p.y >= 0 && p.y < 10) t.grid[p.y][p.x] = p.kind
          if (p.y >= 0 && p.x + 1 < 8) t.grid[p.y][p.x + 1] = p.kind
          // 清理满行或最高堆叠
          for (let r = 9; r >= 0; r--) {
            if (t.grid[r].every((v) => v > 0)) {
              t.grid.splice(r, 1)
              t.grid.unshift(Array(8).fill(0))
            }
          }
          if (t.grid[2].some((v) => v > 0)) {
            for (let r = 0; r < 8; r++) t.grid[r].fill(0)
          }
          const nextKind = ((p.kind) % 5) + 1
          const nextX = (p.x + 3) % 7
          t.piece = { x: nextX, y: 0, kind: nextKind }
        } else {
          p.y += 1
        }
      }
    }
  }

  AgentOfficeScene3D.prototype._renderDeskScreen = function (scr, nowSec, clockText, dt) {
    if (dt > 0) this._stepScreenApp(scr, dt)
    const ctx = scr.ctx
    if (!ctx) return
    const w = 256, h = 128

    // 1. OS 壁纸与桌面环境底色
    if (scr.os === "mac") {
      const g = ctx.createLinearGradient(0, 0, w, h)
      g.addColorStop(0, "#1e1b4b")
      g.addColorStop(0.5, "#7e22ce")
      g.addColorStop(1, "#f97316")
      ctx.fillStyle = g
      ctx.fillRect(0, 0, w, h)
      // macOS 顶部菜单栏
      ctx.fillStyle = "rgba(15, 23, 42, 0.55)"
      ctx.fillRect(0, 0, w, 11)
      ctx.fillStyle = "#f8fafc"
      ctx.beginPath(); ctx.arc(9, 5.5, 2.6, 0, TAU); ctx.fill()
      ctx.fillRect(18, 4.5, 16, 2)
      ctx.fillRect(39, 4.5, 14, 2)
      ctx.font = "bold 7.5px ui-monospace, monospace"
      ctx.textAlign = "right"
      ctx.fillText(clockText || "14:30", w - 6, 8)
      ctx.textAlign = "left"
    } else {
      const g = ctx.createLinearGradient(0, 0, w, h)
      g.addColorStop(0, "#082f49")
      g.addColorStop(0.55, "#0284c7")
      g.addColorStop(1, "#38bdf8")
      ctx.fillStyle = g
      ctx.fillRect(0, 0, w, h)
      // Windows 11 中心 Bloom 光晕圆弧
      const rg = ctx.createRadialGradient(w * 0.52, h * 0.48, 6, w * 0.52, h * 0.48, 62)
      rg.addColorStop(0, "rgba(186, 230, 253, 0.72)")
      rg.addColorStop(0.5, "rgba(14, 165, 233, 0.35)")
      rg.addColorStop(1, "rgba(3, 105, 161, 0)")
      ctx.fillStyle = rg
      ctx.fillRect(0, 0, w, h)
    }

    // 2. 应用主窗口框架
    const wx = 18
    const wy = scr.os === "mac" ? 15 : 8
    const ww = w - 36
    const wh = scr.os === "mac" ? h - 32 : h - 25
    const isLightApp = scr.app === "doc"
    ctx.fillStyle = isLightApp ? "#f8fafc" : "#0b1120"
    ctx.fillRect(wx, wy, ww, wh)
    ctx.strokeStyle = isLightApp ? "#cbd5e1" : "#334155"
    ctx.lineWidth = 1
    ctx.strokeRect(wx + 0.5, wy + 0.5, ww - 1, wh - 1)

    // 窗口标题栏
    ctx.fillStyle = isLightApp ? "#e2e8f0" : "#1e293b"
    ctx.fillRect(wx + 1, wy + 1, ww - 2, 12)
    if (scr.os === "mac") {
      ctx.fillStyle = "#ef4444"; ctx.beginPath(); ctx.arc(wx + 8, wy + 7, 2.3, 0, TAU); ctx.fill()
      ctx.fillStyle = "#f59e0b"; ctx.beginPath(); ctx.arc(wx + 15, wy + 7, 2.3, 0, TAU); ctx.fill()
      ctx.fillStyle = "#22c55e"; ctx.beginPath(); ctx.arc(wx + 22, wy + 7, 2.3, 0, TAU); ctx.fill()
    } else {
      ctx.fillStyle = "#94a3b8"
      ctx.fillRect(wx + ww - 28, wy + 7, 5, 1)
      ctx.strokeStyle = "#94a3b8"
      ctx.strokeRect(wx + ww - 19.5, wy + 4.5, 4.5, 4.5)
      ctx.fillStyle = "#ef4444"
      ctx.fillRect(wx + ww - 11, wy + 4, 6, 5.5)
    }
    ctx.fillStyle = isLightApp ? "#334155" : "#cbd5e1"
    ctx.font = "bold 7.5px ui-sans-serif, system-ui, sans-serif"
    const appTitles = {
      ide: "workspace.ts — Code",
      chart: "Analytics Dashboard",
      doc: "Q4 Sprint Spec.xlsx",
      snake: "Retro Snake",
      breakout: "Neon Breakout",
      tetris: "Block Stacker",
    }
    ctx.fillText(appTitles[scr.app] || "Desktop", wx + (scr.os === "mac" ? 30 : 8), wy + 9.5)

    // 3. 窗口内容区绘制（办公画面 / 小游戏画面）
    const cx = wx + 3
    const cy = wy + 15
    const cw = ww - 6
    const ch = wh - 18

    if (scr.app === "ide") {
      // 左侧文件树
      ctx.fillStyle = "#0f172a"
      ctx.fillRect(cx, cy, 34, ch)
      for (let i = 0; i < 6; i++) {
        ctx.fillStyle = i === Math.floor(scr.phase * 0.5) % 6 ? "#38bdf8" : "#475569"
        ctx.fillRect(cx + 4, cy + 5 + i * 9, 22 + (i % 2) * 4, 3.5)
      }
      // 中间彩色代码流 + 打字光标
      const cols = ["#38bdf8", "#a78bfa", "#34d399", "#f59e0b", "#f472b6", "#e2e8f0"]
      const rand = mulberry32(scr.seed + 7)
      const activeLine = Math.floor(scr.phase * 2.4) % 8
      for (let i = 0; i < 8; i++) {
        const ly = cy + 6 + i * 8
        const indent = ((i + Math.floor(rand() * 3)) % 4) * 7
        const lineW = i === activeLine
          ? 14 + ((scr.phase * 36) % 68)
          : 26 + rand() * 70
        ctx.fillStyle = cols[(i + Math.floor(scr.phase * 0.25)) % cols.length]
        ctx.fillRect(cx + 40 + indent, ly, Math.min(cw - 92 - indent, lineW), 3.5)
        if (i === activeLine && Math.floor(scr.phase * 3) % 2 === 0) {
          ctx.fillStyle = "#f8fafc"
          ctx.fillRect(cx + 42 + indent + Math.min(cw - 94 - indent, lineW), ly - 1, 2, 5.5)
        }
      }
      // 右侧监控终端与进度条
      ctx.fillStyle = "#020617"
      ctx.fillRect(cx + cw - 46, cy, 46, ch)
      ctx.fillStyle = "#10b981"
      ctx.fillRect(cx + cw - 42, cy + 6, 36, 3)
      ctx.fillStyle = "#38bdf8"
      const prog = ((scr.phase * 0.22) % 1)
      ctx.fillRect(cx + cw - 42, cy + ch - 10, 38 * prog, 4)
    } else if (scr.app === "chart") {
      // 3 个顶部 KPI 卡片
      for (let i = 0; i < 3; i++) {
        const kx = cx + 3 + i * ((cw - 12) / 3 + 3)
        const kw = (cw - 12) / 3
        ctx.fillStyle = "#1e293b"
        ctx.fillRect(kx, cy + 3, kw, 18)
        ctx.fillStyle = ["#38bdf8", "#34d399", "#f59e0b"][i]
        ctx.fillRect(kx + 4, cy + 7, kw * (0.45 + 0.35 * Math.abs(Math.sin(scr.phase + i))), 4)
        ctx.fillStyle = "#94a3b8"
        ctx.fillRect(kx + 4, cy + 14, kw * 0.6, 2.5)
      }
      // 动态柱状图 + 折线图
      const barBaseY = cy + ch - 5
      for (let i = 0; i < 9; i++) {
        const bh = 10 + 26 * (0.5 + 0.5 * Math.sin(scr.phase * 1.4 + i * 0.8))
        ctx.fillStyle = i % 2 === 0 ? "#0ea5e9" : "#6366f1"
        ctx.fillRect(cx + 6 + i * ((cw - 12) / 9), barBaseY - bh, 12, bh)
      }
      ctx.strokeStyle = "#34d399"
      ctx.lineWidth = 2
      ctx.beginPath()
      for (let i = 0; i < 9; i++) {
        const px = cx + 12 + i * ((cw - 12) / 9)
        const py = barBaseY - 16 - 24 * (0.5 + 0.5 * Math.cos(scr.phase * 1.2 + i * 0.7))
        if (i === 0) ctx.moveTo(px, py)
        else ctx.lineTo(px, py)
      }
      ctx.stroke()
    } else if (scr.app === "doc") {
      // 浅色协作文档 / 表格画面
      const activeRow = Math.floor(scr.phase * 1.2) % 6
      ctx.fillStyle = "#cbd5e1"
      ctx.fillRect(cx + 3, cy + 3, cw - 6, 10)
      for (let r = 0; r < 6; r++) {
        const ry = cy + 16 + r * 10
        if (r === activeRow) {
          ctx.fillStyle = "#dbeafe"
          ctx.fillRect(cx + 3, ry, cw - 6, 8.5)
        }
        ctx.fillStyle = r === activeRow ? "#2563eb" : "#64748b"
        ctx.fillRect(cx + 6, ry + 2.5, 36, 3.5)
        ctx.fillStyle = "#94a3b8"
        ctx.fillRect(cx + 48, ry + 2.5, 58, 3.5)
        ctx.fillStyle = ["#10b981", "#f59e0b", "#3b82f6"][r % 3]
        ctx.fillRect(cx + 114, ry + 2, 34 + ((r * 17) % 40), 4.5)
      }
    } else if (scr.app === "snake") {
      ctx.fillStyle = "#020617"
      ctx.fillRect(cx, cy, cw, ch)
      const cellW = cw / 14, cellH = ch / 7
      // 红色苹果
      ctx.fillStyle = "#ef4444"
      ctx.beginPath()
      ctx.arc((scr.snake.food[0] + 0.5) * cellW + cx, (scr.snake.food[1] + 0.5) * cellH + cy, Math.min(cellW, cellH) * 0.36, 0, TAU)
      ctx.fill()
      // 绿色贪吃蛇
      scr.snake.body.forEach((seg, idx) => {
        ctx.fillStyle = idx === 0 ? "#4ade80" : "#16a34a"
        ctx.fillRect(cx + seg[0] * cellW + 1.5, cy + seg[1] * cellH + 1.5, cellW - 3, cellH - 3)
      })
    } else if (scr.app === "breakout") {
      ctx.fillStyle = "#020617"
      ctx.fillRect(cx, cy, cw, ch)
      const brickColors = ["#ef4444", "#f59e0b", "#22c55e", "#38bdf8"]
      const bw = (cw - 14) / 7
      for (let r = 0; r < 4; r++) {
        for (let c = 0; c < 7; c++) {
          if (!scr.bricks[r][c]) continue
          ctx.fillStyle = brickColors[r]
          ctx.fillRect(cx + 7 + c * bw, cy + 5 + r * 8, bw - 2, 5.5)
        }
      }
      // 挡板与弹跳白球
      ctx.fillStyle = "#22d3ee"
      ctx.fillRect(cx + scr.ball.padX * cw - 18, cy + ch - 7, 36, 4)
      ctx.fillStyle = "#ffffff"
      ctx.beginPath()
      ctx.arc(cx + scr.ball.x * cw, cy + scr.ball.y * ch, 3.2, 0, TAU)
      ctx.fill()
    } else if (scr.app === "tetris") {
      ctx.fillStyle = "#020617"
      ctx.fillRect(cx, cy, cw, ch)
      const wellX = cx + 28, wellW = 96
      ctx.strokeStyle = "#334155"
      ctx.strokeRect(wellX, cy + 2, wellW, ch - 4)
      const tCols = ["", "#22d3ee", "#facc15", "#a855f7", "#22c55e", "#f97316"]
      const cwCell = wellW / 8, chCell = (ch - 4) / 10
      for (let r = 0; r < 10; r++) {
        for (let c = 0; c < 8; c++) {
          const val = scr.tetris.grid[r][c]
          if (!val) continue
          ctx.fillStyle = tCols[val] || "#38bdf8"
          ctx.fillRect(wellX + c * cwCell + 1, cy + 2 + r * chCell + 1, cwCell - 2, chCell - 2)
        }
      }
      const p = scr.tetris.piece
      ctx.fillStyle = tCols[p.kind] || "#facc15"
      ctx.fillRect(wellX + p.x * cwCell + 1, cy + 2 + p.y * chCell + 1, cwCell - 2, chCell - 2)
      if (p.x + 1 < 8) {
        ctx.fillRect(wellX + (p.x + 1) * cwCell + 1, cy + 2 + p.y * chCell + 1, cwCell - 2, chCell - 2)
      }
      // 右侧 NEXT 预览框
      ctx.fillStyle = "#1e293b"
      ctx.fillRect(wellX + wellW + 10, cy + 6, 46, 28)
      ctx.fillStyle = "#e2e8f0"
      ctx.font = "bold 7px ui-monospace, monospace"
      ctx.fillText("NEXT", wellX + wellW + 16, cy + 16)
      ctx.fillStyle = tCols[(p.kind % 5) + 1]
      ctx.fillRect(wellX + wellW + 22, cy + 20, 18, 8)
    }

    // 4. 底部 Dock 栏 / Windows 11 任务栏（画在桌面最上层）
    if (scr.os === "mac") {
      const dockW = 104, dockH = 12, dockX = (w - dockW) / 2, dockY = h - 14
      ctx.fillStyle = "rgba(255, 255, 255, 0.25)"
      ctx.fillRect(dockX, dockY, dockW, dockH)
      const dockCols = ["#38bdf8", "#22c55e", "#f59e0b", "#ec4899", "#a855f7", "#ef4444"]
      for (let i = 0; i < dockCols.length; i++) {
        ctx.fillStyle = dockCols[i]
        ctx.fillRect(dockX + 8 + i * 16, dockY + 2.5, 9, 7)
      }
    } else {
      ctx.fillStyle = "rgba(15, 23, 42, 0.88)"
      ctx.fillRect(0, h - 13, w, 13)
      // Win11 居中开始图标与任务栏应用
      ctx.fillStyle = "#38bdf8"
      ctx.fillRect(w / 2 - 26, h - 9.5, 3.5, 3.5)
      ctx.fillRect(w / 2 - 22, h - 9.5, 3.5, 3.5)
      ctx.fillRect(w / 2 - 26, h - 5.5, 3.5, 3.5)
      ctx.fillRect(w / 2 - 22, h - 5.5, 3.5, 3.5)
      const winIcons = ["#f59e0b", "#22c55e", "#a855f7", "#ef4444"]
      for (let i = 0; i < winIcons.length; i++) {
        ctx.fillStyle = winIcons[i]
        ctx.fillRect(w / 2 - 12 + i * 11, h - 9, 7, 5)
      }
      ctx.fillStyle = "#e2e8f0"
      ctx.font = "bold 7.5px ui-monospace, monospace"
      ctx.textAlign = "right"
      ctx.fillText(clockText || "14:30", w - 5, h - 4)
      ctx.textAlign = "left"
    }

    if (scr.tex) scr.tex.needsUpdate = true
  }

  AgentOfficeScene3D.prototype._updateDeskScreens = function (dt) {
    const screens = this._deskScreens
    if (!screens || !screens.length) return
    this._screenAcc += dt
    if (this._screenAcc < 0.05) return
    const stepDt = this._screenAcc
    this._screenAcc = 0

    // 统计当前哪些工位正有 Agent 坐在电脑前办公
    const busyDeskIndices = new Set()
    if (this._map) {
      for (const rt of this._map.values()) {
        if (!rt || rt.leaving || rt.mode !== "sit" || !rt.spot || rt.spot.kind !== "desk") continue
        const m = /^desk-(\d+)$/.exec(rt.spot.id)
        if (m) busyDeskIndices.add(Number(m[1]))
      }
    }

    const d = this._getEffectiveDate()
    const hh = String(d.getHours()).padStart(2, "0")
    const mm = String(d.getMinutes()).padStart(2, "0")
    const clockText = `${hh}:${mm}`
    const appsOffice = ["ide", "chart", "doc"]
    const appsGame = ["snake", "breakout", "tetris"]

    // 每轮错峰刷新 2 块屏幕，全部 8 块屏每 0.2s 完成一轮（~5 FPS），极低 CPU/GPU 占用
    const batchSize = Math.min(2, screens.length)
    for (let k = 0; k < batchSize; k++) {
      const idx = (this._screenCursor + k) % screens.length
      const scr = screens[idx]
      if (!scr) continue
      const occupied = busyDeskIndices.has(scr.deskIdx)
      if (occupied && scr.mode !== "office") {
        scr.mode = "office"
        scr.app = appsOffice[scr.deskIdx % appsOffice.length]
        scr.nextSwitchAt = scr.phase + 18
      } else if (scr.phase >= scr.nextSwitchAt) {
        if (occupied) {
          scr.mode = "office"
          const nextIdx = (appsOffice.indexOf(scr.app) + 1) % appsOffice.length
          scr.app = appsOffice[nextIdx]
          scr.nextSwitchAt = scr.phase + 18
        } else {
          const toGame = Math.random() < 0.55
          scr.mode = toGame ? "game" : "office"
          const pool = toGame ? appsGame : appsOffice
          scr.app = pool[Math.floor(Math.random() * pool.length)]
          scr.nextSwitchAt = scr.phase + 16 + Math.random() * 8
        }
      }
      this._renderDeskScreen(scr, this._anim, clockText, stepDt * (screens.length / batchSize))
    }
    this._screenCursor = (this._screenCursor + batchSize) % screens.length
  }

  AgentOfficeScene3D.prototype._buildDesks = function (env, theme) {
    const legMetal = darken(theme.metal, 0.45)
    // 随机打乱 8 个工位的 macOS / Windows 系统分配（4 台 mac + 4 台 win）
    const osPool = DESKS.map((_, idx) => (idx % 2 === 0 ? "mac" : "win"))
    for (let i = osPool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      const tmp = osPool[i]
      osPool[i] = osPool[j]
      osPool[j] = tmp
    }
    const deskH = 1.26

    for (let deskIdx = 0; deskIdx < DESKS.length; deskIdx++) {
      const d = DESKS[deskIdx]
      const g = new THREE.Group()
      env.add(g)
      const fb = new THREE.Group()
      g.add(fb)
      const cx = d.x + d.w / 2
      const cz = d.z + d.d / 2
      const topY = 0.76
      const scr = this._createDeskScreen(deskIdx, osPool[deskIdx])
      this._deskScreens.push(scr)

      // fallback procedural desk while GLB loads
      this._box(fb, darken(theme.desk, 0.14), cx, topY - 0.015, cz, d.w, 0.055, d.d, { rough: 0.55 })
      this._box(fb, lighten(theme.desk, 0.1), cx, topY + 0.02, cz, d.w - 0.025, 0.026, d.d - 0.025, { rough: 0.48 })
      for (const sx of [-1, 1]) {
        const lx = cx + sx * (d.w / 2 - 0.16)
        this._box(fb, legMetal, lx, 0.37, cz, 0.07, 0.7, 0.1, { metal: 0.65, rough: 0.35 })
      }

      const dx = cx - d.seat[0], dz = cz - d.seat[1]
      const len = Math.max(0.001, Math.hypot(dx, dz))
      const nx = dx / len, nz = dz / len
      const rx = -nz, rz = nx
      const screenYaw = Math.atan2(-nx, -nz)

      // fallback monitor
      const mx = cx + nx * 0.19, mz = cz + nz * 0.19
      this._box(fb, theme.metal, mx, topY + 0.045, mz, 0.3, 0.025, 0.2, { metal: 0.65, rough: 0.3 })
      this._cyl(fb, theme.metal, mx, topY + 0.19, mz, 0.03, 0.28, { metal: 0.7, rough: 0.28 })
      const bezel = this._box(fb, "#0f172a", mx, topY + 0.37, mz, 0.84, 0.42, 0.045, { ry: screenYaw, metal: 0.35, rough: 0.35 })
      bezel.castShadow = false

      if (scr.mat) {
        const screenPlane = this._mesh(fb, this.gPlane, null, {
          mat: scr.mat, x: mx - nx * 0.026, y: topY + 0.375, z: mz - nz * 0.026,
          sx: 0.78, sy: 0.36, ry: screenYaw, cast: false, receive: false,
        })
        screenPlane.name = "monitor-screen"
      }

      const kx = cx - nx * 0.16, kz = cz - nz * 0.16
      this._box(fb, "#0f172a", kx - rx * 0.08, topY + 0.052, kz - rz * 0.08, 0.44, 0.024, 0.15, { ry: screenYaw })

      // 优先加载 Style A 一体化现代升降桌套件（含曲面屏、机械键盘、鼠标与奶油台灯）；加载失败时自动回退至程序化桌面
      this._placeGlbFurniture(g, FURN_BASE + "deskSet.glb", {
        x: cx, y: 0, z: cz, targetW: d.w, targetH: deskH, targetD: d.d, ry: screenYaw, fallbackGroup: fb,
      })

      // 贴合 deskSet.glb 曲面屏的动态显示层（加载 GLB 后依然保持亮屏显示）
      if (scr.mat) {
        const screenGroup = new THREE.Group()
        screenGroup.position.set(cx, 0, cz)
        screenGroup.rotation.y = screenYaw
        g.add(screenGroup)
        const curvedGeo = this._createCurvedScreenGeometry(0.61 * d.w, 0.285 * deskH, 0.062 * d.d)
        const curvedMesh = new THREE.Mesh(curvedGeo, scr.mat)
        curvedMesh.position.set(-0.045 * d.w, 0.8275 * deskH, -0.256 * d.d + 0.008)
        curvedMesh.castShadow = false
        curvedMesh.receiveShadow = false
        curvedMesh.name = "curved-monitor-screen-" + deskIdx
        screenGroup.add(curvedMesh)
      }
      if (deskIdx % 2 === 0) {
        this._placeGlbFurniture(g, FURN_BASE + "trashcan.glb", {
          x: cx + rx * (d.w / 2 - 0.14), y: 0, z: cz + rz * (d.w / 2 - 0.14) - nz * 0.18,
          targetH: 0.42, uniform: true,
        })
      }

      // 回退桌面台灯暖光灯泡（挂在 fallbackGroup，避免与 deskSet.glb 自带台灯重叠）
      const dlx = cx + nx * 0.16 + rx * 0.56, dlz = cz + nz * 0.16 + rz * 0.56
      const shadeMat = this._envMaterial({
        color: mixColor(theme.accent, "#334155", 0.4), emissive: "#000000", emissiveIntensity: 0,
        roughness: 0.35, metalness: 0.4,
      })
      const bulbMat = this._envMaterial({
        color: "#d1d5db", emissive: "#000000", emissiveIntensity: 0,
        roughness: 0.2, metalness: 0.05,
      })
      this._mesh(fb, this.gSphere, null, {
        mat: bulbMat, x: dlx, y: topY + 0.25, z: dlz,
        sx: 0.075, sy: 0.075, sz: 0.075, cast: false,
      })
      this._lampFixtures.push({
        bulbMat,
        shadeMat,
        maxBulbEi: 1.55,
        maxShadeEi: 0.22,
        shadeGlow: "#ffe4b5",
      })
      this._buildChair(g, d, theme)
    }
  }

  AgentOfficeScene3D.prototype._makeScreenTexture = function () {
    return this._texture(256, 160, (ctx, w, h) => {
      ctx.fillStyle = "#091122"
      ctx.fillRect(0, 0, w, h)
      // top bar + traffic dots
      ctx.fillStyle = "#13223d"
      ctx.fillRect(0, 0, w, 16)
      ctx.fillStyle = "#ef4444"; ctx.beginPath(); ctx.arc(10, 8, 3, 0, TAU); ctx.fill()
      ctx.fillStyle = "#f59e0b"; ctx.beginPath(); ctx.arc(20, 8, 3, 0, TAU); ctx.fill()
      ctx.fillStyle = "#22c55e"; ctx.beginPath(); ctx.arc(30, 8, 3, 0, TAU); ctx.fill()
      // left file sidebar
      ctx.fillStyle = "#0e1a30"
      ctx.fillRect(0, 16, 46, h - 28)
      for (let i = 0; i < 9; i++) {
        ctx.fillStyle = i === 2 ? "#38bdf8" : "#475569"
        ctx.fillRect(8, 24 + i * 11, 26 + (i % 2) * 8, 4)
      }
      // code editor lines
      const colors = ["#38bdf8", "#a78bfa", "#34d399", "#f59e0b", "#f472b6", "#e2e8f0"]
      const rand = mulberry32(20241031)
      for (let i = 0; i < 12; i++) {
        const y = 24 + i * 8.5
        const indent = (i % 4) * 9
        ctx.fillStyle = colors[i % colors.length]
        ctx.globalAlpha = 0.85
        ctx.fillRect(56 + indent, y, 24 + rand() * 78, 3.5)
      }
      // right telemetry / terminal pane
      ctx.globalAlpha = 1
      ctx.fillStyle = "#0c162b"
      ctx.fillRect(w - 64, 16, 64, h - 28)
      ctx.strokeStyle = "#10b981"
      ctx.lineWidth = 2
      ctx.beginPath()
      ctx.moveTo(w - 58, 70)
      ctx.lineTo(w - 44, 54)
      ctx.lineTo(w - 30, 62)
      ctx.lineTo(w - 16, 40)
      ctx.lineTo(w - 6, 46)
      ctx.stroke()
      // bottom status bar
      ctx.fillStyle = "#1d4ed8"
      ctx.fillRect(0, h - 12, w, 12)
    })
  }

  AgentOfficeScene3D.prototype._buildChair = function (parent, d, theme) {
    const [sx, sz] = d.seat
    const g = new THREE.Group()
    g.position.set(sx, 0, sz)
    g.rotation.y = faceAngle(d.face)
    parent.add(g)
    const fb = new THREE.Group()
    g.add(fb)
    const chair = mixColor(theme.chair, theme.accent, 0.14)
    const frameMetal = darken(theme.metal, 0.42)
    this._box(fb, chair, 0, 0.45, 0.02, 0.5, 0.075, 0.48, { rough: 0.72 })
    this._box(fb, darken(chair, 0.16), 0, 0.76, -0.22, 0.46, 0.52, 0.055, { rx: -0.08, rough: 0.78 })
    this._cyl(fb, frameMetal, 0, 0.25, 0, 0.03, 0.36, { metal: 0.75, rough: 0.28 })
    this._placeGlbFurniture(g, FURN_BASE + "chairDesk.glb", {
      x: 0, y: 0, z: 0, targetH: 0.94, uniform: true, fallbackGroup: fb,
    })
  }

  // ---- sofas, rug, plants, coffee, games ------------------------------

  AgentOfficeScene3D.prototype._buildSofa = function (env, theme) {
    const fabric = theme.sofa
    const fb = new THREE.Group()
    env.add(fb)
    // fallback shapes during instant first paint
    this._box(fb, fabric, 0.56, 0.4, 6.65, 0.96, 0.5, 4.3)
    this._box(fb, fabric, 3.35, 0.4, 10.45, 1.05, 0.5, 1.0)
    this._box(fb, mixColor(theme.accent, theme.floor, 0.65), 2.65, 0.012, 7.75, 3.9, 0.02, 4.2, { cast: false })

    // 混元 3D & CC0 休息区家具组合：西墙贴边双联长沙发、粉色地毯、居中玻璃茶几、读物、单人布艺沙发椅与阅读角落地灯
    const sofaGroup = new THREE.Group()
    env.add(sofaGroup)
    this._placeGlbFurniture(sofaGroup, FURN_BASE + "loungeSofaLong.glb", {
      x: 0.56, y: 0, z: 5.55, targetW: 2.15, targetH: 0.88, targetD: 0.96, ry: Math.PI / 2, fallbackGroup: fb,
    })
    this._placeGlbFurniture(sofaGroup, FURN_BASE + "loungeSofaLong.glb", {
      x: 0.56, y: 0, z: 7.75, targetW: 2.15, targetH: 0.88, targetD: 0.96, ry: Math.PI / 2,
    })
    this._placeGlbFurniture(sofaGroup, FURN_BASE + "loungeDesignSofa.glb", {
      x: 3.35, y: 0, z: 10.45, targetH: 0.88, uniform: true, ry: Math.PI * 0.92,
    })
    this._placeGlbFurniture(sofaGroup, FURN_BASE + "rugRounded.glb", {
      x: 2.65, y: 0.008, z: 7.75, targetW: 3.9, targetH: 0.025, targetD: 4.2, cast: false,
    })
    this._placeGlbFurniture(sofaGroup, FURN_BASE + "tableCoffeeGlass.glb", {
      x: 2.22, y: 0, z: 7.5, targetW: 1.26, targetH: 0.44, targetD: 0.76, ry: Math.PI / 2,
    })
    this._placeGlbFurniture(sofaGroup, FURN_BASE + "books.glb", {
      x: 2.22, y: 0.44, z: 7.4, targetH: 0.14, uniform: true, ry: 0.35,
    })
    this._placeGlbFurniture(sofaGroup, FURN_BASE + "bear.glb", {
      x: 0.62, y: 0.42, z: 4.88, targetH: 0.34, uniform: true, ry: Math.PI / 2,
    })
    // 休息区阅读角落地灯（同样接入本机时间自动开关灯系统）
    this._placeGlbFurniture(sofaGroup, FURN_BASE + "lampRoundFloor.glb", {
      x: 0.68, y: 0, z: 9.48, targetH: 1.72, uniform: true,
    })
    const flBulbMat = this._envMaterial({
      color: "#d1d5db", emissive: "#000000", emissiveIntensity: 0, roughness: 0.2,
    })
    this._mesh(sofaGroup, this.gSphere, null, {
      mat: flBulbMat, x: 0.68, y: 1.48, z: 9.48, sx: 0.12, sy: 0.12, sz: 0.12, cast: false,
    })
    this._lampFixtures.push({ bulbMat: flBulbMat, maxBulbEi: 1.55 })
  }

  AgentOfficeScene3D.prototype._buildWallClock = function (env, theme) {
    const g = new THREE.Group()
    // centered cleanly on the solid wall section between window 1 (3.8) and window 2 (8.0)
    g.position.set(5.9, 2.08, 0.06)
    env.add(g)
    // brushed metal rim + recessed back plate
    this._cyl(g, darken(theme.metal, 0.35), 0, 0, 0, 0.35, 0.055, { rx: Math.PI / 2, metal: 0.72, rough: 0.26, cast: false })
    const dialTex = this._texture(256, 256, (ctx, w, h) => {
      const cx = w / 2, cy = h / 2, r = w * 0.46
      ctx.fillStyle = "#faf8f5"
      ctx.fillRect(0, 0, w, h)
      ctx.beginPath()
      ctx.arc(cx, cy, r, 0, TAU)
      ctx.fillStyle = "#ffffff"
      ctx.fill()
      ctx.lineWidth = 6
      ctx.strokeStyle = "#cbd5e1"
      ctx.stroke()
      for (let i = 0; i < 60; i++) {
        const a = (i / 60) * TAU - Math.PI / 2
        const major = i % 5 === 0
        const r1 = r * (major ? 0.8 : 0.88)
        const r2 = r * 0.94
        ctx.strokeStyle = major ? "#0f172a" : "#94a3b8"
        ctx.lineWidth = major ? 4 : 2
        ctx.beginPath()
        ctx.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1)
        ctx.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2)
        ctx.stroke()
      }
      ctx.fillStyle = "#1e293b"
      ctx.font = "bold 24px ui-sans-serif, system-ui, sans-serif"
      ctx.textAlign = "center"
      ctx.textBaseline = "middle"
      ctx.fillText("12", cx, cy - r * 0.62)
      ctx.fillText("3", cx + r * 0.62, cy)
      ctx.fillText("6", cx, cy + r * 0.62)
      ctx.fillText("9", cx - r * 0.62, cy)
      ctx.fillStyle = "#64748b"
      ctx.font = "bold 12px ui-monospace, monospace"
      ctx.fillText("AGENT OFFICE", cx, cy + r * 0.3)
    })
    const faceMat = this._envMaterial({
      color: "#ffffff", map: dialTex || null,
      emissive: "#fef3c7", emissiveIntensity: 0.08, roughness: 0.28, metalness: 0.05,
    })
    // CircleGeometry faces +Z with upright UVs (12 at top, 3 right, 6 bottom, 9 left)
    this._mesh(g, this.gCircle, null, {
      mat: faceMat, x: 0, y: 0, z: 0.032, sx: 0.61, sy: 0.61, sz: 1, cast: false,
    })
    const hourPivot = new THREE.Group(); hourPivot.position.set(0, 0, 0.042); g.add(hourPivot)
    this._box(hourPivot, "#0f172a", 0, 0.08, 0, 0.025, 0.16, 0.012, { cast: false })
    const minPivot = new THREE.Group(); minPivot.position.set(0, 0, 0.048); g.add(minPivot)
    this._box(minPivot, "#1e293b", 0, 0.11, 0, 0.017, 0.22, 0.012, { cast: false })
    const secPivot = new THREE.Group(); secPivot.position.set(0, 0, 0.055); g.add(secPivot)
    this._box(secPivot, "#ef4444", 0, 0.105, 0, 0.009, 0.24, 0.008, { emissive: "#ef4444", ei: 0.4, cast: false })
    this._cyl(g, "#f59e0b", 0, 0, 0.06, 0.024, 0.016, { rx: Math.PI / 2, metal: 0.8, cast: false })
    this._wallClock = { group: g, hourPivot, minPivot, secPivot, faceMat }
  }

  AgentOfficeScene3D.prototype._buildBaseProps = function (env, theme) {
    // plants in the corners and by the lounge
    const spots = [[0.65, 11.25], [15.32, 11.25], [15.2, 5.7], [0.55, 3.65], [2.8, 3.1], [10.2, 11.32]]
    for (let i = 0; i < spots.length; i++) this._buildPlant(env, theme, spots[i][0], spots[i][1], 0.65 + (i % 3) * 0.13)
    // ceiling pendant lamps: 1 dedicated lamp directly above each of the 8 workstations + 3 lounge/leisure area lamps (11 total)
    const addCeilingPendant = (x, z, opts) => {
      const o = opts || {}
      const shadeScale = o.shadeScale || 0.56
      const shadeH = o.shadeH || 0.21
      const bulbSize = o.bulbSize || 0.19
      const shadeY = o.shadeY || 2.58
      const bulbY = o.bulbY || 2.47
      const cordH = Math.max(0.2, 3.16 - shadeY - shadeH * 0.4)
      this._cyl(env, darken(theme.metal, 0.45), x, 3.16, z, 0.075, 0.04, { cast: false, metal: 0.6 })
      this._cyl(env, darken(theme.metal, 0.4), x, 3.16 - cordH / 2, z, 0.012, cordH, { cast: false })
      const shadeMat = this._envMaterial({
        color: theme.accent, emissive: theme.accent, emissiveIntensity: 0.25, roughness: 0.35, metalness: 0.35,
      })
      const bulbMat = this._envMaterial({
        color: "#fff3d4", emissive: "#ffe4b5", emissiveIntensity: 1.3, roughness: 0.18, metalness: 0.05,
      })
      this._mesh(env, this.gCone, null, {
        mat: shadeMat, x, y: shadeY, z, sx: shadeScale, sy: shadeH, sz: shadeScale, cast: false,
      })
      this._mesh(env, this.gSphere, null, {
        mat: bulbMat, x, y: bulbY, z, sx: bulbSize, sy: bulbSize, sz: bulbSize, cast: false,
      })
      this._lampFixtures.push({
        bulbMat,
        shadeMat,
        maxBulbEi: 1.65,
        maxShadeEi: 0.38,
        shadeGlow: theme.accent,
      })
    }
    for (const d of DESKS) {
      addCeilingPendant(d.x + d.w / 2, d.z + d.d / 2, {
        shadeScale: 0.44,
        shadeH: 0.18,
        bulbSize: 0.15,
        shadeY: 2.66,
        bulbY: 2.56,
      })
    }
    for (const [x, z] of [[2.4, 7.2], [4.45, 4.65], [13.9, 8.8]]) {
      addCeilingPendant(x, z, {
        shadeScale: 0.56,
        shadeH: 0.21,
        bulbSize: 0.19,
        shadeY: 2.58,
        bulbY: 2.47,
      })
    }
    this._buildWallClock(env, theme)
    // 入口衣帽架 + 休息区音响与电视装饰
    this._placeGlbFurniture(env, FURN_BASE + "coatRackStanding.glb", {
      x: 0.45, y: 0, z: 1.55, targetH: 1.65, uniform: true,
    })
    this._placeGlbFurniture(env, FURN_BASE + "speaker.glb", {
      x: 4.82, y: 0, z: 11.4, targetH: 0.92, uniform: true, ry: Math.PI,
    })
    this._placeGlbFurniture(env, FURN_BASE + "televisionModern.glb", {
      x: 5.85, y: 0.68, z: 11.42, targetW: 1.15, targetH: 0.72, targetD: 0.18, ry: Math.PI,
    })
    this._box(env, darken(theme.wood, 0.25), 5.85, 0.34, 11.42, 1.45, 0.68, 0.45)
  }

  AgentOfficeScene3D.prototype._buildPlant = function (parent, theme, x, z, scale) {
    const g = new THREE.Group()
    g.position.set(x, 0, z)
    g.scale.setScalar(scale)
    parent.add(g)
    const fb = new THREE.Group()
    g.add(fb)
    this._cyl(fb, mixColor(theme.wood, "#b45309", 0.35), 0, 0.2, 0, 0.26, 0.4, { rough: 0.72 })
    this._cyl(fb, "#22c55e", 0, 0.68, 0, 0.22, 0.5, { cast: false })
    const modelName = Math.round(x * 10 + z) % 2 === 0 ? "pottedPlant.glb" : "plantSmall2.glb"
    this._placeGlbFurniture(g, FURN_BASE + modelName, {
      x: 0, y: 0, z: 0, targetH: modelName === "pottedPlant.glb" ? 1.25 : 0.92, uniform: true, fallbackGroup: fb,
    })
    if (parent === this.env) this._placeDecoration(g)
  }

  AgentOfficeScene3D.prototype._propBuilders = {}

  AgentOfficeScene3D.prototype._propBuilders.coffee = function (env, theme) {
    const g = new THREE.Group()
    env.add(g)
    const fb = new THREE.Group()
    g.add(fb)
    this._box(fb, theme.wood, 1.65, 0.48, 0.48, 2.2, 0.9, 0.8, { rough: 0.62 })
    this._box(fb, lighten(theme.wood, 0.32), 1.65, 0.96, 0.48, 2.32, 0.08, 0.92, { rough: 0.3 })
    this._placeGlbFurniture(g, FURN_BASE + "kitchenBar.glb", {
      x: 1.1, y: 0, z: 0.48, targetW: 1.15, targetH: 0.96, targetD: 0.85, fallbackGroup: fb,
    })
    this._placeGlbFurniture(g, FURN_BASE + "kitchenBar.glb", {
      x: 2.22, y: 0, z: 0.48, targetW: 1.15, targetH: 0.96, targetD: 0.85,
    })
    this._placeGlbFurniture(g, FURN_BASE + "kitchenCoffeeMachine.glb", {
      x: 1.25, y: 0.96, z: 0.48, targetH: 0.52, uniform: true,
    })
    // glowing COFFEE BAR wall menu sign
    const signTex = this._texture(256, 96, (ctx, w, h) => {
      ctx.fillStyle = "#1c1917"
      ctx.fillRect(0, 0, w, h)
      ctx.strokeStyle = theme.accent
      ctx.lineWidth = 4
      ctx.strokeRect(6, 6, w - 12, h - 12)
      ctx.fillStyle = "#fef3c7"
      ctx.font = "bold 36px ui-sans-serif, system-ui, sans-serif"
      ctx.textAlign = "center"
      ctx.textBaseline = "middle"
      ctx.fillText("COFFEE BAR", w / 2, h / 2)
    })
    this._box(g, darken(theme.wood, 0.2), 1.65, 1.66, 0.22, 1.26, 0.52, 0.08, { cast: false })
    if (signTex) {
      const sm = this._envMaterial({ map: signTex, emissiveMap: signTex, emissive: "#ffe4b5", emissiveIntensity: 0.45 })
      this._mesh(g, this.gPlane, null, { mat: sm, x: 1.65, y: 1.66, z: 0.27, sx: 1.12, sy: 0.42, cast: false })
    }
    for (let i = 0; i < 3; i++) this._cyl(g, ["#e5e7eb", "#f59e0b", "#38bdf8"][i], 2.15 + i * 0.22, 1.02, 0.58, 0.048, 0.1)
  }

  AgentOfficeScene3D.prototype._propBuilders.pingpong = function (env, theme) {
    const g = new THREE.Group()
    env.add(g)
    const fb = new THREE.Group()
    g.add(fb)
    const x = 4.45, z = 4.65
    // pro tournament blue tabletop + crisp white boundary & center service line (fallback until pingPongTable.glb exists)
    this._box(fb, "#0f172a", x, 0.73, z, 2.52, 0.05, 1.46, { metal: 0.45 })
    this._box(fb, "#155e75", x, 0.77, z, 2.46, 0.045, 1.4, { rough: 0.32 })
    // boundary stripes
    this._box(fb, "#f8fafc", x, 0.796, z - 0.67, 2.42, 0.008, 0.025, { cast: false })
    this._box(fb, "#f8fafc", x, 0.796, z + 0.67, 2.42, 0.008, 0.025, { cast: false })
    this._box(fb, "#f8fafc", x - 1.2, 0.796, z, 0.025, 0.008, 1.36, { cast: false })
    this._box(fb, "#f8fafc", x + 1.2, 0.796, z, 0.025, 0.008, 1.36, { cast: false })
    this._box(fb, "#f8fafc", x, 0.796, z, 2.42, 0.008, 0.022, { cast: false })
    // net posts & semi-transparent mesh net
    this._cyl(fb, "#334155", x, 0.87, z - 0.73, 0.02, 0.2, { metal: 0.7, cast: false })
    this._cyl(fb, "#334155", x, 0.87, z + 0.73, 0.02, 0.2, { metal: 0.7, cast: false })
    this._box(fb, "#ffffff", x, 0.94, z, 0.015, 0.022, 1.46, { cast: false })
    this._box(fb, "#e2e8f0", x, 0.865, z, 0.012, 0.14, 1.44, { opacity: 0.65, cast: false })
    // undercarriage steel legs + crossbars
    for (const sx of [-0.96, 0.96]) for (const sz of [-0.54, 0.54]) {
      this._box(fb, darken(theme.metal, 0.45), x + sx, 0.36, z + sz, 0.065, 0.72, 0.065, { metal: 0.6 })
    }
    this._box(fb, darken(theme.metal, 0.45), x, 0.24, z, 1.9, 0.04, 0.04, { metal: 0.6, cast: false })
    // idle resting paddles on table (hidden automatically while workers are playing)
    const tablePaddles = new THREE.Group()
    tablePaddles.position.y = 0.795
    g.add(tablePaddles)
    for (const [px, pz, col, dir] of [[x - 0.84, z - 0.22, "#dc2626", -1], [x + 0.84, z + 0.22, "#1e3a8a", 1]]) {
      this._cyl(tablePaddles, "#0f172a", px, 0.011, pz, 0.098, 0.016, { cast: false })
      this._cyl(tablePaddles, col, px, 0.012, pz, 0.092, 0.020, { cast: false })
      this._box(tablePaddles, "#a16207", px + dir * 0.11, 0.011, pz, 0.12, 0.020, 0.036, { cast: false })
    }
    // dynamic pingpong ball
    const ball = this._sphere(g, "#ffffff", x - 0.35, 0.795 + 0.038, z + 0.08, 0.038, {
      emissive: "#fef3c7", ei: 0.22, rough: 0.25, cast: false,
    })
    this._pingpongState = {
      centerX: x,
      centerZ: z,
      tableY: 0.795,
      ball,
      tablePaddles,
      active: false,
      clock: 0,
    }
    // 优先加载外部 Style A / 自定义 pingPongTable.glb，加载成功后压平烘焙球拍并铺设纯净台面覆层
    this._placeGlbFurniture(g, FURN_BASE + "pingPongTable.glb", {
      x,
      y: 0,
      z,
      targetW: 2.52,
      targetD: 1.56,
      targetH: 0.945,
      fallbackGroup: fb,
      onPlaced: (holder, scaledBox) => {
        // 1. 克隆 GLB 几何体并压平左半台烘焙的红拍凸起（保留 x ∈ [0.0081, 0.0282] 的球网与网夹）
        holder.traverse((n) => {
          if (!n.isMesh || !n.geometry) return
          const geo = n.geometry.clone()
          n.geometry = geo
          this._envGeo.add(geo)
          geo.computeBoundingBox()
          const bb = geo.boundingBox
          const pos = geo.attributes && geo.attributes.position
          if (!bb || !pos) return
          const minY = bb.min.y
          const sy = bb.max.y - minY
          if (sy <= 1e-4) return
          const capY = minY + 0.805 * sy
          let modified = false
          for (let i = 0; i < pos.count; i++) {
            const vx = pos.getX(i)
            const vy = pos.getY(i)
            if ((vx < -0.015 || vx > 0.055) && vy > capY) {
              pos.setY(i, capY)
              modified = true
            }
          }
          if (modified) {
            pos.needsUpdate = true
            geo.computeVertexNormals()
            geo.computeBoundingBox()
            geo.computeBoundingSphere()
          }
        })
        // 2. 铺设纯净比赛蓝台面覆层与清晰白线（彻底遮盖烘焙红拍贴图与 UV 杂线，保留原木桌腿、包边与球网）
        const glbHeight = scaledBox.max.y - scaledBox.min.y
        const plateCenterY = scaledBox.min.y + 0.813 * glbHeight
        const topSurfaceY = plateCenterY + 0.006
        const topSkin = new THREE.Group()
        g.add(topSkin)
        this._box(topSkin, "#24658c", x, plateCenterY, z, 2.44, 0.012, 1.25, {
          rough: 0.36, metal: 0.05, cast: false, receive: true,
        })
        const lineY = topSurfaceY + 0.002
        this._box(topSkin, "#f8fafc", x, lineY, z - 0.59, 2.38, 0.004, 0.022, { cast: false, receive: true })
        this._box(topSkin, "#f8fafc", x, lineY, z + 0.59, 2.38, 0.004, 0.022, { cast: false, receive: true })
        this._box(topSkin, "#f8fafc", x - 1.18, lineY, z, 0.022, 0.004, 1.20, { cast: false, receive: true })
        this._box(topSkin, "#f8fafc", x + 1.18, lineY, z, 0.022, 0.004, 1.20, { cast: false, receive: true })
        this._box(topSkin, "#f8fafc", x, lineY, z, 2.38, 0.004, 0.018, { cast: false, receive: true })
        // 3. 同步静止球拍与乒乓球到真实台面高度 topSurfaceY
        tablePaddles.position.y = topSurfaceY
        if (this._pingpongState) {
          this._pingpongState.tableY = topSurfaceY
          if (!this._pingpongState.active && this._pingpongState.ball) {
            this._pingpongState.ball.position.y = topSurfaceY + 0.038
          }
        }
      },
    })
  }

  AgentOfficeScene3D.prototype._propBuilders.bookshelf = function (env, theme) {
    const g = new THREE.Group()
    env.add(g)
    const fb = new THREE.Group()
    g.add(fb)
    const x = 15.22, z = 2.4
    this._box(fb, theme.wood, x, 1.15, z, 0.34, 2.28, 2.25)
    for (const sy of [0.3, 0.78, 1.26, 1.74, 2.18]) {
      this._box(fb, darken(theme.wood, 0.14), x - 0.12, sy, z, 0.42, 0.045, 2.22, { cast: false })
    }
    this._placeGlbFurniture(g, FURN_BASE + "bookcaseOpen.glb", {
      x: 15.62, y: 0, z: 1.85, targetW: 1.05, targetH: 1.85, targetD: 0.5, ry: -Math.PI / 2, fallbackGroup: fb,
    })
    this._placeGlbFurniture(g, FURN_BASE + "bookcaseOpen.glb", {
      x: 15.62, y: 0, z: 2.95, targetW: 1.05, targetH: 1.85, targetD: 0.5, ry: -Math.PI / 2,
    })

    // 丰富多彩的 3D 藏书与书架摆件（挂入 fb：混元高精 bookcaseOpen.glb 自带立体书架与藏书摆件，加载后自动切换隐藏）
    const booksGroup = new THREE.Group()
    fb.add(booksGroup)
    const rand = mulberry32(4207)
    const palette = [
      "#dc2626", "#2563eb", "#059669", "#d97706", "#7c3aed", "#0284c7", "#e11d48",
      "#f59e0b", "#0f766e", "#f1f5f9", "#4f46e5", "#ea580c", "#1e293b", "#16a34a",
    ]
    const shelfYs = [0.34, 0.82, 1.30, 1.78]
    const shelfCenters = [1.85, 2.95]

    for (let si = 0; si < shelfCenters.length; si++) {
      const zCenter = shelfCenters[si]
      for (let li = 0; li < shelfYs.length; li++) {
        const yBase = shelfYs[li]
        let cursorZ = zCenter - 0.39
        const endZ = zCenter + 0.39
        let idx = 0
        while (cursorZ < endZ - 0.05) {
          // 偶尔留出空白，插入斜靠书籍或横叠书堆或陶瓷小摆件
          if (idx > 0 && rand() < 0.16 && cursorZ + 0.19 < endZ) {
            if (rand() < 0.48) {
              // 横叠 2~3 本书
              const stackCount = 2 + Math.floor(rand() * 2)
              let stackY = yBase
              const stackZ = cursorZ + 0.095
              for (let k = 0; k < stackCount; k++) {
                const sh = 0.04 + rand() * 0.018
                const sw = 0.16 + rand() * 0.03
                const col = palette[Math.floor(rand() * palette.length)]
                this._box(booksGroup, col, 15.11, stackY + sh / 2, stackZ, 0.24, sh, sw, { rough: 0.62, cast: false })
                this._box(booksGroup, "#f8fafc", 14.985, stackY + sh / 2, stackZ, 0.008, sh * 0.72, sw * 0.86, { cast: false })
                stackY += sh + 0.002
              }
              cursorZ += 0.21
            } else if (li >= 2 && rand() < 0.45) {
              // 小陶瓷花瓶 / 装饰盒
              const vaseCol = ["#38bdf8", "#f59e0b", "#e11d48", "#10b981"][(si + li) % 4]
              this._cyl(booksGroup, vaseCol, 15.11, yBase + 0.095, cursorZ + 0.075, 0.048, 0.19, { rough: 0.3, cast: false })
              cursorZ += 0.16
            } else {
              // 斜靠着一本书
              const h = 0.24 + rand() * 0.07
              const col = palette[Math.floor(rand() * palette.length)]
              this._box(booksGroup, col, 15.12, yBase + h * 0.46, cursorZ + 0.08, 0.24, h, 0.042, {
                rx: rand() < 0.5 ? 0.22 : -0.22, rough: 0.62, cast: false,
              })
              cursorZ += 0.15
            }
            idx++
            continue
          }

          const thick = 0.032 + rand() * 0.032
          if (cursorZ + thick > endZ) break
          const h = 0.21 + rand() * 0.12
          const depth = 0.22 + rand() * 0.06
          const xPos = 15.12 + (rand() - 0.5) * 0.04
          const col = palette[Math.floor(rand() * palette.length)]
          const bz = cursorZ + thick / 2
          this._box(booksGroup, col, xPos, yBase + h / 2, bz, depth, h, thick, { rough: 0.65, cast: false })
          // 书脊细腰封装饰（朝西面，确保斜45°视角清楚可见）
          const bandCol = rand() < 0.5 ? "#fef3c7" : lighten(col, 0.45)
          this._box(booksGroup, bandCol, xPos - depth / 2 - 0.003, yBase + h * 0.68, bz, 0.006, 0.024, thick * 0.86, { cast: false })
          cursorZ += thick + 0.004
          idx++
        }
      }
    }
  }

  AgentOfficeScene3D.prototype._propBuilders.whiteboard = function (env, theme) {
    const g = new THREE.Group()
    g.position.set(14.65, 0, 0.16)
    env.add(g)
    this._box(g, theme.trim, 0, 1.75, 0, 1.9, 1.2, 0.09)
    const tex = this._texture(512, 300, (ctx, w, h) => {
      ctx.fillStyle = "#f8fafc"
      ctx.fillRect(0, 0, w, h)
      ctx.strokeStyle = "#e2e8f0"
      ctx.lineWidth = 2
      for (let x = 0; x <= w; x += 32) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke() }
      for (let y = 0; y <= h; y += 32) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke() }
      ctx.fillStyle = "#1e293b"
      ctx.font = "bold 30px ui-sans-serif, system-ui, sans-serif"
      ctx.fillText("SHIP IT", 34, 52)
      ctx.fillStyle = "#2563eb"
      ctx.fillRect(36, 78, 210, 6)
      ctx.fillRect(36, 102, 160, 6)
      ctx.fillStyle = "#16a34a"
      ctx.fillRect(36, 140, 300, 5)
      ctx.fillRect(36, 164, 250, 5)
      ctx.fillStyle = "#f59e0b"
      ctx.fillRect(36, 202, 190, 5)
      ctx.fillStyle = "#dc2626"
      ctx.beginPath(); ctx.arc(390, 168, 46, 0, TAU); ctx.stroke()
      ctx.font = "bold 20px ui-sans-serif, system-ui, sans-serif"
      ctx.fillText("next", 368, 174)
    })
    if (tex) {
      const m = new THREE.MeshBasicMaterial({ map: tex })
      this._envMat.add(m)
      this._mesh(g, this.gPlane, null, { mat: m, x: 0, y: 1.75, z: 0.06, sx: 1.7, sy: 1.0 })
    }
    this._box(g, darken(theme.metal, 0.4), 0, 1.1, 0.08, 1.9, 0.06, 0.16)
    for (const x of [-0.55, 0.1, 0.7]) this._box(g, ["#2563eb", "#dc2626", "#16a34a"][Math.floor((x + 1) * 10) % 3], x, 1.16, 0.08, 0.02, 0.18, 0.02, { cast: false })
  }

  AgentOfficeScene3D.prototype._propBuilders.arcade = function (env, theme) {
    const g = new THREE.Group()
    g.position.set(15.48, 0, 9.45)
    g.rotation.y = -Math.PI / 2
    env.add(g)
    this._box(g, darken(theme.accent, 0.45), 0, 0.85, 0, 0.9, 1.7, 0.72)
    this._box(g, "#111827", 0, 1.08, 0.38, 0.72, 0.52, 0.03, { cast: false })
    this._box(g, "#111827", 0, 1.6, 0.38, 0.78, 0.2, 0.05, { cast: false })
    this._box(g, theme.accent, 0, 1.62, 0.41, 0.7, 0.12, 0.01, { emissive: theme.accent, ei: 0.9, cast: false })
    this._box(g, "#0b1224", 0, 1.22, 0.42, 0.62, 0.42, 0.03, { cast: false })
    const tex = this._texture(128, 96, (ctx, w, h) => {
      ctx.fillStyle = "#0b1224"; ctx.fillRect(0, 0, w, h)
      const rand = mulberry32(77)
      for (let i = 0; i < 45; i++) {
        ctx.fillStyle = ["#22d3ee", "#f472b6", "#facc15", "#4ade80"][Math.floor(rand() * 4)]
        ctx.fillRect(Math.floor(rand() * w / 8) * 8, Math.floor(rand() * h / 8) * 8, 8, 8)
      }
      ctx.fillStyle = "#f8fafc"; ctx.font = "bold 14px ui-sans-serif, system-ui, sans-serif"; ctx.fillText("PLAY", 8, 18)
    })
    if (tex) {
      const m = new THREE.MeshBasicMaterial({ map: tex })
      this._envMat.add(m)
      this._mesh(g, this.gPlane, null, { mat: m, x: 0, y: 1.22, z: 0.44, sx: 0.55, sy: 0.36 })
    }
    this._box(g, "#1f2937", 0, 0.96, 0.55, 0.7, 0.08, 0.26, { cast: false })
    this._cyl(g, "#ef4444", -0.14, 1.04, 0.55, 0.04, 0.14)
    this._sphere(g, "#ef4444", -0.14, 1.12, 0.55, 0.055, { cast: false })
    this._cyl(g, "#22d3ee", 0.13, 1.02, 0.55, 0.03, 0.06, { cast: false })
    this._cyl(g, "#facc15", 0.24, 1.02, 0.55, 0.03, 0.06, { cast: false })
  }

  AgentOfficeScene3D.prototype._propBuilders.vending = function (env, theme) {
    const g = new THREE.Group()
    g.position.set(15.48, 0, 7.65)
    g.rotation.y = -Math.PI / 2
    env.add(g)

    // 底部防滑支脚
    for (const fx of [-0.4, 0.4]) for (const fz of [-0.26, 0.26]) {
      this._cyl(g, "#0f172a", fx, 0.035, fz, 0.045, 0.07, { metal: 0.6 })
    }
    // 主柜体（深蓝灰金属外壳 + 奶油白前装饰框）
    this._box(g, "#1e293b", 0, 1.07, 0, 1.02, 2.02, 0.72, { metal: 0.42, rough: 0.36 })
    this._box(g, "#f8fafc", 0, 1.07, 0.34, 0.98, 1.96, 0.06, { rough: 0.32, cast: false })
    // 顶部品牌发光灯箱
    this._box(g, "#0f172a", 0, 1.92, 0.37, 0.92, 0.22, 0.04, { cast: false })
    const headerTex = this._texture(256, 64, (ctx, w, h) => {
      ctx.fillStyle = "#0f172a"
      ctx.fillRect(0, 0, w, h)
      ctx.fillStyle = "#38bdf8"
      ctx.fillRect(6, 6, w - 12, 4)
      ctx.fillRect(6, h - 10, w - 12, 4)
      ctx.fillStyle = "#fef3c7"
      ctx.font = "bold 24px ui-sans-serif, system-ui, sans-serif"
      ctx.textAlign = "center"
      ctx.textBaseline = "middle"
      ctx.fillText("SNACKS & DRINKS", w / 2, h / 2)
    })
    if (headerTex) {
      const hm = this._envMaterial({ map: headerTex, emissiveMap: headerTex, emissive: "#bae6fd", emissiveIntensity: 0.65 })
      this._mesh(g, this.gPlane, null, { mat: hm, x: 0, y: 1.92, z: 0.395, sx: 0.86, sy: 0.17, cast: false })
    }

    // 左侧透明陈列窗背板与柔和内照明
    this._box(g, "#0b1224", -0.14, 1.2, 0.24, 0.64, 1.16, 0.24, { cast: false })
    this._box(g, "#fffbeb", -0.14, 1.2, 0.14, 0.58, 1.08, 0.02, { emissive: "#fef3c7", ei: 0.45, rough: 0.4, cast: false })

    // 4 层货架 + 零食袋与饮料罐
    const snackCols = ["#ef4444", "#f59e0b", "#fb923c", "#a855f7", "#34d399", "#ec4899"]
    const drinkCols = ["#38bdf8", "#dc2626", "#22c55e", "#facc15", "#f472b6", "#3b82f6"]
    const shelfYs = [1.56, 1.31, 1.04, 0.79]
    for (let row = 0; row < shelfYs.length; row++) {
      const sy = shelfYs[row]
      this._box(g, "#cbd5e1", -0.14, sy, 0.23, 0.58, 0.022, 0.18, { metal: 0.7, rough: 0.3, cast: false })
      for (let colIdx = 0; colIdx < 5; colIdx++) {
        const px = -0.36 + colIdx * 0.11
        if (row < 2) {
          // 零食袋 / 小方盒
          const c = snackCols[(row * 5 + colIdx) % snackCols.length]
          this._box(g, c, px, sy + 0.085, 0.24, 0.082, 0.135, 0.055, { rough: 0.42, cast: false })
          this._box(g, "#ffffff", px, sy + 0.105, 0.27, 0.055, 0.036, 0.008, { cast: false })
        } else {
          // 彩色饮料易拉罐与瓶装饮品
          const c = drinkCols[(row * 5 + colIdx) % drinkCols.length]
          this._cyl(g, c, px, sy + 0.075, 0.24, 0.032, 0.125, { metal: 0.38, rough: 0.24, cast: false })
          this._cyl(g, "#e2e8f0", px, sy + 0.14, 0.24, 0.028, 0.012, { metal: 0.75, cast: false })
        }
      }
    }
    // 玻璃外窗（半透明高光）
    const glassMat = this._envMaterial({
      color: "#e0f2fe", opacity: 0.24, transparent: true, roughness: 0.12, metalness: 0.15,
    })
    this._mesh(g, this.gBox, null, { mat: glassMat, x: -0.14, y: 1.2, z: 0.37, sx: 0.62, sy: 1.12, sz: 0.018, cast: false })

    // 右侧交互区（显示屏 + 按钮矩阵 + NFC 刷卡区）
    this._box(g, "#1e293b", 0.32, 1.22, 0.37, 0.24, 0.82, 0.025, { metal: 0.45, cast: false })
    this._box(g, "#0284c7", 0.32, 1.48, 0.388, 0.17, 0.14, 0.012, { emissive: "#38bdf8", ei: 0.7, cast: false })
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 3; c++) {
        this._box(g, (r === 3 && c === 2) ? "#22c55e" : "#e2e8f0", 0.27 + c * 0.05, 1.32 - r * 0.055, 0.39, 0.032, 0.032, 0.012, {
          emissive: (r === 3 && c === 2) ? "#22c55e" : "#94a3b8", ei: 0.35, cast: false,
        })
      }
    }
    this._box(g, "#10b981", 0.32, 0.96, 0.39, 0.14, 0.07, 0.012, { emissive: "#10b981", ei: 0.55, cast: false })

    // 下方取货口（深凹槽 + 暖光）
    this._box(g, "#0f172a", -0.14, 0.32, 0.36, 0.62, 0.28, 0.08, { cast: false })
    this._box(g, "#334155", -0.14, 0.34, 0.402, 0.54, 0.18, 0.015, { opacity: 0.65, cast: false })
    this._box(g, "#fef3c7", -0.14, 0.44, 0.38, 0.52, 0.016, 0.015, { emissive: "#fde68a", ei: 0.85, cast: false })
  }

  // ---- scene-specific props ------------------------------------------

  // Part coordinates are local to each ornament; placement reserves their
  // actual body-height bounds against furniture, routes and other decorations.
  const part = (color, x, y, z, w, h, d, glow = false, shape = "box") => ({ color, x, y, z, w, h, d, glow, shape })
  const ornament = (name, x, z, w, d, parts) => ({ name, x, z, w, d, parts })
  const ORNAMENTS = {
    library: [
      ornament("book-wall", 9, 11, 1.5, .4, [part("wood", .75, 1, .2, 1.5, 2, .4), ...Array.from({ length: 24 }, (_, i) => part(i % 2 ? "sofa" : "trim", .13 + i % 6 * .25, .3 + Math.floor(i / 6) * .45, .42, .18, .3, .04))]),
      ornament("sliding-ladder", 11, 11, .6, .4, [part("wood", .05, 1, .2, .08, 2, .12), part("wood", .55, 1, .2, .08, 2, .12), ...Array.from({ length: 6 }, (_, i) => part("trim", .3, .15 + i * .32, .2, .55, .06, .16))]),
      ornament("globe", 12, 11, .7, .7, [part("wood", .35, .08, .35, .7, .16, .7), part("metal", .35, .45, .35, .08, .75, .08), part("accent", .35, 1.05, .35, .65, .65, .65, false, "sphere")]),
      ornament("fireplace", 14, 11, 1.2, .6, [part("wood", .6, .1, .3, 1.2, .2, .6), part("wall", .12, .65, .3, .24, 1.3, .6), part("wall", 1.08, .65, .3, .24, 1.3, .6), part("trim", .6, 1.3, .3, 1.2, .16, .6), part("#efaf61", .6, .4, .32, .55, .4, .35, true)]),
    ],
    cyberlab: [
      ornament("server-rack", 9, 11, .9, .55, [part("metal", .45, .9, .25, .9, 1.8, .5), ...Array.from({ length: 5 }, (_, i) => part("wood", .45, .2 + i * .3, .51, .75, .2, .04)), part("accent", .08, .9, .54, .04, 1.6, .03, true)]),
      ornament("hologram-table", 11, 11, .7, .7, [part("metal", .35, .4, .35, .6, .8, .6), part("accent", .35, .84, .35, .7, .08, .7), part("#39ced6", .35, 1.2, .35, .55, .55, .55, true, "sphere")]),
      ornament("cable-bank", 12, 11, .6, .7, [part("wood", .3, .12, .35, .6, .24, .7), ...Array.from({ length: 3 }, (_, i) => part("metal", .1 + i * .2, .27, .35, .08, .08, .7))]),
      ornament("neon-pylon", 14, 11, .6, .6, [part("metal", .3, .08, .3, .6, .16, .6), part("#d778bd", .3, 1, .3, .12, 1.8, .12, true)]),
    ],
    greenhouse: [
      ornament("flower-island", 9, 11, 1.2, .6, [part("wood", .6, .16, .3, 1.2, .32, .6), ...Array.from({ length: 3 }, (_, i) => part("plant", .22 + i * .38, .52, .3, .38, .38, .38, false, "sphere"))]),
      ornament("pond", 11, 11, .8, .8, [part("metal", .4, .13, .4, .8, .26, .8), part("#72b8c7", .4, .27, .4, .68, .02, .68, true)]),
      ornament("flower-rack", 12, 11, 1, .5, [part("wood", .06, .7, .25, .12, 1.4, .5), part("wood", .94, .7, .25, .12, 1.4, .5), part("trim", .5, .35, .25, 1, .08, .5), part("trim", .5, 1, .25, 1, .08, .5), part("plant", .5, 1.3, .25, .8, .5, .4)]),
      ornament("watering-can", 14, 11, .65, .5, [part("accent", .25, .3, .25, .5, .6, .5), part("metal", .53, .4, .25, .3, .12, .12), part("metal", .25, .7, .25, .12, .25, .12)]),
    ],
    arctic: [
      ornament("heater", 9, 11, 1, .55, [part("metal", .5, .5, .25, 1, 1, .5), ...Array.from({ length: 5 }, (_, i) => part("#e2b04a", .15 + i * .18, .5, .51, .07, .65, .02, true))]),
      ornament("instrument-case", 11, 11, .7, .6, [part("wood", .35, .35, .3, .7, .7, .6), part("trim", .35, .72, .3, .7, .08, .6), part("metal", .35, .8, .3, .4, .08, .1)]),
      ornament("radio", 12, 11, .8, .5, [part("metal", .4, .4, .25, .8, .8, .5), part("accent", .25, .5, .51, .3, .25, .04, true), part("trim", .68, 1.15, .25, .04, .7, .04)]),
      ornament("supply-crates", 14, 11, .7, .6, [part("wood", .35, .3, .3, .7, .6, .6), part("trim", .35, .63, .3, .7, .06, .6), part("metal", .35, .76, .3, .4, .2, .4)]),
    ],
    rainynight: [
      ornament("coffee-bar", 9, 11, 1, .6, [part("wood", .5, .48, .3, 1, .96, .6), part("trim", .5, 1, .3, 1, .08, .6), part("metal", .5, 1.25, .3, .4, .45, .4), part("#ffc66f", .15, 1.08, .3, .12, .12, .12, true)]),
      ornament("umbrella-stand", 11, 11, .5, .5, [part("metal", .25, .3, .25, .5, .6, .5), part("accent", .16, .9, .25, .08, 1.2, .08), part("wood", .34, .8, .25, .08, 1, .08)]),
      ornament("floor-lamp", 12, 11, .5, .5, [part("metal", .25, .04, .25, .5, .08, .5), part("metal", .25, .85, .25, .06, 1.7, .06), part("accent", .25, 1.7, .25, .5, .22, .5), part("#ffcf8a", .25, 1.57, .25, .35, .06, .35, true)]),
      ornament("side-table", 14, 11, .7, .5, [part("wood", .35, .36, .25, .7, .08, .5), part("metal", .08, .18, .08, .08, .36, .08), part("metal", .62, .18, .42, .08, .36, .08)]),
      ornament("coffee-shelf", 13, 10, .6, .5, [part("wood", .3, .38, .25, .6, .76, .5), part("trim", .3, .8, .25, .6, .08, .5), part("accent", .3, .95, .25, .3, .22, .3)]),
    ],
  }

  AgentOfficeScene3D.prototype._propBuilders.ornaments = function (env, theme) {
    for (const item of ORNAMENTS[theme.id]) {
      const g = new THREE.Group()
      g.name = item.name
      g.position.set(item.x, 0, item.z)
      env.add(g)
      for (const p of item.parts) {
        const color = theme[p.color] || p.color
        const options = p.glow ? { emissive: color, ei: .65 } : {}
        if (p.shape === "sphere") this._sphere(g, color, p.x, p.y, p.z, p.w / 2, options)
        else this._box(g, color, p.x, p.y, p.z, p.w, p.h, p.d, options)
      }
    }
  }

  AgentOfficeScene3D.prototype._propBuilders.console = function (env, theme) {
    const g = new THREE.Group()
    g.position.set(13.1, 0, 3.3)
    env.add(g)
    this._box(g, theme.metal, 0, 0.5, 0, 1.6, 0.2, 0.9)
    this._box(g, darken(theme.metal, 0.4), 0, 0.4, 0, 1.4, 0.8, 0.2)
    for (let i = -1; i <= 1; i++) {
      this._box(g, "#0b1224", i * 0.45, 0.85, -0.1, 0.36, 0.28, 0.04, { cast: false })
      this._box(g, i === 0 ? "#22d3ee" : "#38bdf8", i * 0.45, 0.85, -0.075, 0.28, 0.16, 0.01, { emissive: "#22d3ee", ei: 0.8, cast: false })
    }
    this._box(g, theme.accent, 0, 0.62, 0.2, 1.3, 0.03, 0.2, { emissive: theme.accent, ei: 0.4, cast: false })
  }

  AgentOfficeScene3D.prototype._propBuilders.reactor = function (env, theme) {
    const g = new THREE.Group()
    g.position.set(14.45, 0, 6.9)
    env.add(g)
    this._cyl(g, darken(theme.metal, 0.45), 0, 0.3, 0, 0.65, 0.6)
    this._cyl(g, "#0b1224", 0, 1.0, 0, 0.4, 1.1)
    this._cyl(g, "#22d3ee", 0, 1.05, 0, 0.26, 0.9, { emissive: "#22d3ee", ei: 1.4, cast: false })
    this._mesh(g, this.gTorus, "#22d3ee", { x: 0, y: 1.2, z: 0, rx: Math.PI / 2, emissive: "#22d3ee", ei: 1.1, cast: false })
    this._mesh(g, this.gTorus, "#22d3ee", { x: 0, y: 0.8, z: 0, rx: Math.PI / 2, sx: 0.8, sy: 0.8, sz: 0.8, emissive: "#22d3ee", ei: 1.1, cast: false })
    const light = new THREE.PointLight("#22d3ee", 9, 6, 2)
    light.position.set(0, 1.2, 0)
    g.add(light)
  }

  AgentOfficeScene3D.prototype._propBuilders.holo = function (env, theme) {
    const g = new THREE.Group()
    g.position.set(6.7, 0, 3.35)
    env.add(g)
    this._cyl(g, darken(theme.metal, 0.4), 0, 0.25, 0, 0.7, 0.5)
    this._cyl(g, theme.accent, 0, 0.52, 0, 0.66, 0.06, { emissive: theme.accent, ei: 0.6, cast: false })
    this._ico(g, "#22d3ee", 0, 1.05, 0, 0.36, { emissive: "#22d3ee", ei: 1.1, cast: false, opacity: 0.82 })
    this._mesh(g, this.gTorus, "#22d3ee", { x: 0, y: 1.05, z: 0, rx: Math.PI / 2, sy: 0.5, emissive: "#22d3ee", ei: 0.9, cast: false })
    const light = new THREE.PointLight("#22d3ee", 6, 4.5, 2)
    light.position.set(0, 1.1, 0)
    g.add(light)
  }

  AgentOfficeScene3D.prototype._propBuilders.cafe = function (env, theme) {
    // counter and espresso bar along the east wall
    const g = new THREE.Group()
    env.add(g)
    this._box(g, theme.wood, 14.7, 0.5, 6.2, 0.9, 1.0, 2.6)
    this._box(g, lighten(theme.wood, 0.18), 14.7, 1.02, 6.2, 1.0, 0.08, 2.7)
    this._box(g, darken(theme.metal, 0.5), 14.55, 1.28, 5.8, 0.5, 0.42, 0.6)
    this._box(g, "#e5e7eb", 14.55, 1.48, 5.8, 0.44, 0.05, 0.52, { cast: false })
    for (let i = 0; i < 5; i++) this._cyl(g, ["#f59e0b", "#f8fafc", "#38bdf8", "#ef4444", "#10b981"][i], 14.5, 1.08, 5.1 + i * 0.28, 0.09, 0.1)
    // two round tables with stools
    for (const [x, z] of [[5.0, 4.45], [7.5, 5.3]]) {
      const g = new THREE.Group()
      env.add(g)
      this._cyl(g, theme.wood, x, 0.72, z, 0.55, 0.08)
      this._cyl(g, darken(theme.metal, 0.4), x, 0.36, z, 0.07, 0.72)
      this._cyl(g, darken(theme.metal, 0.4), x, 0.03, z, 0.3, 0.06)
      for (const a of [0, TAU / 3, (TAU * 2) / 3]) {
        const sx = x + Math.cos(a) * 0.85, sz = z + Math.sin(a) * 0.85
        this._cyl(g, theme.accent, sx, 0.32, sz, 0.22, 0.07)
        this._cyl(g, darken(theme.metal, 0.4), sx, 0.15, sz, 0.03, 0.3)
      }
      this._cyl(g, "#f8fafc", x + 0.12, 0.8, z - 0.08, 0.08, 0.08)
    }
    // string lights across the room
    for (let i = 0; i < 9; i++) {
      const x = 2.2 + i * 1.45
      this._sphere(env, "#ffe6a3", x, 2.65 + Math.sin(i * 1.3) * 0.08, 7.4, 0.07, { emissive: "#ffd27a", ei: 1.4, cast: false })
    }
  }

  AgentOfficeScene3D.prototype._propBuilders.throne = function (env, theme) {
    const g = new THREE.Group()
    g.position.set(7.3, 0, 11.1)
    env.add(g)
    this._box(g, darken(theme.wall, 0.2), 0, 0.12, 0, 2.2, 0.24, 1.3)
    this._box(g, darken(theme.wall, 0.3), 0, 0.28, -0.2, 1.8, 0.32, 1.0)
    this._box(g, theme.accent, 0, 0.48, -0.15, 1.0, 0.14, 0.8, { metal: 0.6, rough: 0.35 })
    this._box(g, theme.accent, 0, 1.25, 0.5, 1.4, 1.65, 0.2, { metal: 0.6, rough: 0.35 })
    this._box(g, "#7f1d1d", 0, 1.2, 0.36, 1.0, 1.15, 0.1)
    this._box(g, theme.accent, 0, 2.14, 0.5, 1.6, 0.1, 0.26, { metal: 0.7, rough: 0.3 })
    for (const x of [-0.45, 0.45]) this._sphere(g, theme.accent, x, 2.24, 0.5, 0.09, { metal: 0.8, rough: 0.3 })
    this._box(g, "#7f1d1d", 0, 0.62, 0.8, 1.6, 0.1, 0.6)
  }

  AgentOfficeScene3D.prototype._propBuilders.banners = function (env, theme) {
    for (const x of [2.2, 6.2, 11.8]) {
      this._box(env, darken(theme.accent, 0.25), x, 2.1, 0.08, 0.9, 1.5, 0.04, { cast: false })
      this._box(env, theme.trim, x, 2.1, 0.12, 0.26, 0.26, 0.02, { cast: false })
      this._cone(env, darken(theme.accent, 0.25), x, 1.28, 0.09, 0.5, 0.22, { ry: Math.PI / 2, cast: false })
    }
    const g = new THREE.Group()
    g.position.set(0.1, 0, 7.6)
    g.rotation.y = Math.PI / 2
    env.add(g)
    this._box(g, darken(theme.accent, 0.25), 0, 2.1, 0, 0.9, 1.5, 0.04, { cast: false })
    this._box(g, theme.trim, 0, 2.1, 0.06, 0.26, 0.26, 0.02, { cast: false })
  }

  AgentOfficeScene3D.prototype._propBuilders.braziers = function (env, theme) {
    for (const [x, z] of [[3.2, 10.85], [9.0, 10.85]]) {
      const g = new THREE.Group()
      g.position.set(x, 0, z)
      env.add(g)
      this._cyl(g, darken(theme.metal, 0.4), 0, 0.32, 0, 0.34, 0.64)
      this._cyl(g, theme.metal, 0, 0.72, 0, 0.42, 0.14)
      this._cone(g, "#f59e0b", 0, 0.96, 0, 0.26, 0.42, { emissive: "#f59e0b", ei: 1.3, cast: false })
      this._cone(g, "#fbbf24", 0, 1.02, 0, 0.16, 0.3, { emissive: "#fbbf24", ei: 1.5, cast: false })
      const light = new THREE.PointLight("#f59e0b", 5, 4, 2)
      light.position.set(0, 1.15, 0)
      g.add(light)
    }
  }

  AgentOfficeScene3D.prototype._propBuilders.barrels = function (env, theme) {
    const g = new THREE.Group()
    g.position.set(1.4, 0, 9.4)
    env.add(g)
    for (const [x, z, y, r] of [[0, 0, 0.38, 0.32], [0.65, 0.1, 0.38, 0.3], [0.3, 0.65, 0.38, 0.3], [0.3, 0.25, 1.0, 0.28]]) {
      this._cyl(g, theme.wood, x, y, z, r, 0.75)
      for (const yy of [-0.22, 0.22]) this._mesh(g, this.gTorus, theme.metal, { x, y: y + yy, z, rx: Math.PI / 2, sx: r / 0.34, sy: r / 0.34, sz: r / 0.34, metal: 0.5, rough: 0.5 })
    }
    this._buildPlant(g, theme, 0.6, 0.7, 0.55)
  }

  AgentOfficeScene3D.prototype._propBuilders.treasure = function (env, theme) {
    const g = new THREE.Group()
    g.position.set(12.05, 0, 10.7)
    env.add(g)
    this._box(g, "#7c2d12", 0, 0.3, 0, 1.0, 0.6, 0.7)
    this._box(g, "#b45309", 0, 0.64, -0.3, 1.0, 0.18, 0.2)
    this._box(g, theme.accent, 0, 0.5, 0.34, 0.2, 0.2, 0.08, { metal: 0.7, rough: 0.3 })
    for (let i = 0; i < 12; i++) {
      const a = i * 1.9
      this._cyl(g, i % 3 ? theme.accent : "#fde68a", 0.35 + Math.cos(a) * 0.28, 0.72 + (i % 2) * 0.04, Math.sin(a) * 0.22, 0.07, 0.035, { cast: false })
    }
    this._cyl(g, "#e5e7eb", -0.15, 1.0, 0.1, 0.03, 0.5, { rz: 0.7 })
    this._box(g, "#e5e7eb", -0.05, 1.2, 0.1, 0.28, 0.06, 0.16, { cast: false })
  }

  AgentOfficeScene3D.prototype._propBuilders.mast = function (env, theme) {
    const g = new THREE.Group()
    g.position.set(12.9, 0, 7.2)
    env.add(g)
    this._cyl(g, theme.wood, 0, 1.9, 0, 0.16, 3.8)
    this._cyl(g, darken(theme.wood, 0.3), 0, 2.6, 0, 0.06, 2.8, { rz: Math.PI / 2 })
    const sail = this._box(g, "#f1e5cf", 0, 2.9, 0.02, 2.4, 1.5, 0.04, { cast: false })
    sail.rotation.y = 0.12
    this._box(g, "#f8fafc", 0, 3.6, 0.05, 0.7, 0.7, 0.02, { cast: false })
    this._box(g, "#0b1224", 0, 3.6, 0.06, 0.5, 0.14, 0.01, { cast: false })
    this._box(g, "#0b1224", 0, 3.52, 0.06, 0.34, 0.08, 0.01, { cast: false })
    this._box(g, theme.accent, 0, 4.15, 0, 0.5, 0.25, 0.04, { cast: false })
  }

  AgentOfficeScene3D.prototype._propBuilders.cannons = function (env, theme) {
    for (const [x, z, ry] of [[3.1, 11.2, 0], [9.2, 11.2, 0], [15.0, 10.9, -Math.PI / 2]]) {
      const g = new THREE.Group()
      g.position.set(x, 0, z)
      g.rotation.y = ry
      env.add(g)
      this._box(g, darken(theme.wood, 0.2), 0, 0.22, 0, 1.0, 0.2, 0.55)
      this._cyl(g, "#111827", 0, 0.42, 0, 0.18, 1.25, { rz: Math.PI / 2 })
      this._cyl(g, "#374151", 0, 0.42, 0.55, 0.22, 0.1, { rz: Math.PI / 2 })
      for (const wx of [-0.35, 0.35]) this._cyl(g, darken(theme.wood, 0.3), wx, 0.18, 0, 0.2, 0.06, { rx: Math.PI / 2 })
    }
  }

  AgentOfficeScene3D.prototype._propBuilders.tombstones = function (env, theme) {
    const rand = mulberry32(1013)
    for (let i = 0; i < 9; i++) {
      const x = 4.3 + (i % 5) * 0.95 + rand() * 0.14
      const z = 10.75 + Math.floor(i / 5) * 0.55 + rand() * 0.1
      const g = new THREE.Group()
      g.position.set(x, 0, z)
      g.rotation.z = (rand() - 0.5) * 0.12
      env.add(g)
      this._box(g, "#6b7280", 0, 0.42, 0, 0.5, 0.84, 0.14)
      this._cyl(g, "#6b7280", 0, 0.84, 0, 0.25, 0.08, { rx: Math.PI / 2, ry: Math.PI / 2 })
      this._box(g, "#4b5563", 0, 0.42, 0.08, 0.28, 0.02, 0.01, { cast: false })
    }
    for (const [x, z] of [[12.8, 11.2], [14.2, 10.9]]) {
      this._box(env, "#6b7280", x, 0.4, z, 0.44, 0.8, 0.14)
      this._cyl(env, "#6b7280", x, 0.8, z, 0.22, 0.07, { rx: Math.PI / 2, ry: Math.PI / 2 })
    }
  }

  AgentOfficeScene3D.prototype._propBuilders.deadtrees = function (env, theme) {
    for (const [x, z, s] of [[2.7, 10.8, 1], [15.1, 11.2, 0.85], [0.65, 8.7, 0.65]]) {
      const g = new THREE.Group()
      g.position.set(x, 0, z)
      g.scale.setScalar(s)
      env.add(g)
      this._cyl(g, "#3f3a34", 0, 1.2, 0, 0.13, 2.4)
      for (const [a, y, l] of [[0.4, 1.9, 0.9], [2.5, 1.6, 0.8], [4.3, 2.1, 0.7], [1.4, 2.35, 0.6]]) {
        this._cyl(g, "#3f3a34", Math.cos(a) * l * 0.4, y, Math.sin(a) * l * 0.4, 0.055, l, { rz: 0.9, ry: a })
      }
    }
  }

  AgentOfficeScene3D.prototype._propBuilders.candles = function (env, theme) {
    const rand = mulberry32(66)
    for (let i = 0; i < 10; i++) {
      const x = 4.2 + rand() * 4.3, z = 7.4 + rand() * 3.0
      this._cyl(env, "#e5e7eb", x, 0.12 + rand() * 0.1, z, 0.05, 0.22 + rand() * 0.2)
      this._sphere(env, "#fbbf24", x, 0.28 + rand() * 0.12, z, 0.035, { emissive: "#fbbf24", ei: 1.6, cast: false })
    }
    const light = new THREE.PointLight("#8b5cf6", 7, 6, 2)
    light.position.set(6.5, 1.4, 8.8)
    env.add(light)
  }

  // ---------------------------------------------------------------------
  // workers: voxel people with walk / sit / idle poses
  // ---------------------------------------------------------------------

  AgentOfficeScene3D.prototype._normalizeAgents = function (list) {
    if (!Array.isArray(list)) return []
    const seen = new Set()
    const out = []
    for (const item of list) {
      if (!item || typeof item !== "object") continue
      const key = typeof item.key === "string" ? item.key : (item.key == null ? "" : String(item.key))
      if (!key || seen.has(key)) continue
      seen.add(key)
      out.push({
        key,
        agent: item.agent == null ? key : String(item.agent),
        brand: item.brand && typeof item.brand === "object" ? item.brand : { name: key, color: "" },
        status: typeof item.status === "string" && item.status ? item.status.toLowerCase() : "idle",
        isSupervisor: !!item.isSupervisor,
        sub: item.sub == null ? "" : String(item.sub),
        title: item.title == null ? "" : String(item.title),
        project: item.project == null ? "" : String(item.project),
        at: item.at, step: item.step == null ? "" : String(item.step),
        query: item.query, reply: item.reply, error: item.error,
        idle: !!item.idle,
      })
      if (out.length >= MAX_AGENTS) break
    }
    return out
  }

  AgentOfficeScene3D.prototype._workerColor = function (a) {
    const brand = a.brand || {}
    if (brand.color) return colorToHex(brand.color, "")
    const h = hashKey(a.agent || a.key) % 360
    return "hsl(" + h + " 58% 46%)"
  }

  AgentOfficeScene3D.prototype._buildOpenBookGroup = function () {
    const g = new THREE.Group()
    g.visible = false
    // 硬壳封面左右翼
    this._box(g, "#334155", -0.072, -0.008, 0, 0.145, 0.012, 0.19, { rz: -0.24, rough: 0.65, cast: false })
    this._box(g, "#334155", 0.072, -0.008, 0, 0.145, 0.012, 0.19, { rz: 0.24, rough: 0.65, cast: false })
    // 书脊
    this._box(g, "#1e293b", 0, -0.022, 0, 0.024, 0.014, 0.192, { rough: 0.7, cast: false })
    // 翻开的米白内页
    this._box(g, "#fffbeb", -0.068, 0.004, 0, 0.13, 0.016, 0.174, { rz: -0.24, rough: 0.85, cast: false })
    this._box(g, "#fef3c7", 0.068, 0.004, 0, 0.13, 0.016, 0.174, { rz: 0.24, rough: 0.85, cast: false })
    // 淡淡文字行纹
    for (let i = -2; i <= 2; i++) {
      this._box(g, "#94a3b8", -0.068, 0.014, i * 0.028, 0.088, 0.004, 0.009, { rz: -0.24, cast: false })
      this._box(g, "#94a3b8", 0.068, 0.014, i * 0.028, 0.088, 0.004, 0.009, { rz: 0.24, cast: false })
    }
    return g
  }

  AgentOfficeScene3D.prototype._buildCupProp = function () {
    const g = new THREE.Group()
    g.visible = false
    this._cyl(g, "#f8fafc", 0, 0, 0, 0.04, 0.092, { rough: 0.35, cast: false })
    this._cyl(g, "#78350f", 0, 0.043, 0, 0.034, 0.01, { rough: 0.25, cast: false })
    this._box(g, "#f59e0b", 0, -0.005, 0, 0.084, 0.036, 0.084, { rough: 0.75, cast: false })
    return g
  }

  AgentOfficeScene3D.prototype._buildSnackProp = function () {
    const g = new THREE.Group()
    g.visible = false
    this._cyl(g, "#38bdf8", 0, 0, 0, 0.034, 0.115, { metal: 0.42, rough: 0.22, cast: false })
    this._cyl(g, "#e2e8f0", 0, 0.058, 0, 0.03, 0.01, { metal: 0.75, cast: false })
    this._box(g, "#fef08a", 0, 0.004, 0.028, 0.042, 0.05, 0.014, { cast: false })
    return g
  }

  AgentOfficeScene3D.prototype._makeWorker = function (a) {
    const T = THREE
    const group = new T.Group()
    group.name = "worker:" + a.key
    const clothing = this._workerColor(a)
    const seed = hashKey(a.key)
    const skin = SKIN[seed % SKIN.length]
    const hair = HAIR[(seed >>> 3) % HAIR.length]
    const pants = PANTS[(seed >>> 6) % PANTS.length]
    const shoe = SHOES[(seed >>> 9) % SHOES.length]
    const parts = {}

    // 1. 腿部与双色圆润运动鞋
    parts.legL = new T.Group()
    parts.legL.position.set(-0.105, 0.56, 0)
    group.add(parts.legL)
    this._mesh(parts.legL, this.gCapsuleLeg, pants, { y: -0.22, rough: 0.78 })
    this._mesh(parts.legL, this.gShoe, shoe, { x: 0, y: -0.48, z: 0.04, rx: Math.PI / 2, rough: 0.5 })
    this._box(parts.legL, "#f8fafc", 0, -0.53, 0.04, 0.13, 0.032, 0.22, { rough: 0.65, cast: false })

    parts.legR = new T.Group()
    parts.legR.position.set(0.105, 0.56, 0)
    group.add(parts.legR)
    this._mesh(parts.legR, this.gCapsuleLeg, pants, { y: -0.22, rough: 0.78 })
    this._mesh(parts.legR, this.gShoe, shoe, { x: 0, y: -0.48, z: 0.04, rx: Math.PI / 2, rough: 0.5 })
    this._box(parts.legR, "#f8fafc", 0, -0.53, 0.04, 0.13, 0.032, 0.22, { rough: 0.65, cast: false })

    // 2. 圆润胶囊躯干 + 卫衣兜帽 + 腰带 + 领口 + 状态徽章
    parts.torsoMesh = this._mesh(group, this.gCapsuleTorso, clothing, {
      y: 0.84, sx: 1.06, sy: 0.96, sz: 0.86, rough: 0.72,
    })
    this._mesh(group, this.gCapsuleTorso, mixColor(clothing, "#ffffff", 0.18), {
      y: 0.82, z: 0.045, sx: 0.72, sy: 0.68, sz: 0.72, rough: 0.75, cast: false,
    })
    // 领口圆环 & 后背卫衣帽兜 & 脖子
    this._mesh(group, this.gTorus, mixColor(clothing, "#ffffff", 0.35), {
      y: 1.05, rx: Math.PI / 2, sx: 0.4, sy: 0.4, sz: 0.55, cast: false,
    })
    this._sphere(group, darken(clothing, 0.15), 0, 1.03, -0.135, 0.11, { sx: 0.24, sy: 0.14, sz: 0.14 })
    this._cyl(group, skin, 0, 1.12, 0, 0.056, 0.11, { rough: 0.6, cast: false })
    this._cyl(group, "#1e293b", 0, 0.635, 0, 0.175, 0.05, { sx: 0.36, sy: 0.045, sz: 0.3, rough: 0.5, cast: false })
    // 状态呼吸灯徽章（随 thinking/executing/error/done 变化）
    const badge = this._sphere(group, "#ffffff", 0.115, 0.92, 0.148, 0.036, { cast: false })
    parts.badge = badge
    // 挂绳胸牌 & 主控小领带
    this._box(group, clothing, 0, 0.96, 0.142, 0.13, 0.025, 0.015, { cast: false })
    this._box(group, "#f8fafc", 0, 0.88, 0.146, 0.075, 0.1, 0.015, { cast: false })
    if (a.isSupervisor) {
      this._box(group, "#dc2626", 0, 0.93, 0.152, 0.045, 0.15, 0.014, { cast: false })
    }

    // 3. 立体圆润双臂 + 手掌 + 隐藏式乒乓球拍
    parts.armL = new T.Group()
    parts.armL.position.set(-0.235, 1.02, 0)
    group.add(parts.armL)
    this._sphere(parts.armL, clothing, 0, -0.02, 0, 0.058, { rough: 0.72 })
    this._mesh(parts.armL, this.gCapsuleArm, clothing, { y: -0.17, rough: 0.72 })
    this._sphere(parts.armL, skin, 0, -0.34, 0, 0.052, { rough: 0.58 })

    parts.armR = new T.Group()
    parts.armR.position.set(0.235, 1.02, 0)
    group.add(parts.armR)
    this._sphere(parts.armR, clothing, 0, -0.02, 0, 0.058, { rough: 0.72 })
    this._mesh(parts.armR, this.gCapsuleArm, clothing, { y: -0.17, rough: 0.72 })
    this._sphere(parts.armR, skin, 0, -0.34, 0, 0.052, { rough: 0.58 })

    // 右手乒乓球拍（平时隐藏，走到乒乓球台打球时自动显示）
    const paddleGroup = new T.Group()
    paddleGroup.position.set(0, -0.38, 0.1)
    paddleGroup.rotation.set(0.45, 0, 0.15)
    parts.armR.add(paddleGroup)
    const paddleHandle = this._box(paddleGroup, "#7c2d12", 0, 0, 0, 0.03, 0.022, 0.13, { cast: false })
    const paddleFace = this._cyl(paddleGroup, "#dc2626", 0, 0, 0.12, 0.09, 0.022, { cast: false })
    const paddleRim = this._cyl(paddleGroup, "#0f172a", 0, 0, 0.12, 0.094, 0.014, { cast: false })
    paddleHandle.visible = false
    paddleFace.visible = false
    paddleRim.visible = false
    parts.paddleMeshes = [paddleHandle, paddleFace, paddleRim]

    // 右手咖啡杯 & 零食饮料罐（各自仅在接咖啡 / 零售机取物时显示）
    parts.cupGroup = this._buildCupProp()
    parts.cupGroup.position.set(0, -0.35, 0.07)
    parts.armR.add(parts.cupGroup)

    parts.snackGroup = this._buildSnackProp()
    parts.snackGroup.position.set(0, -0.35, 0.07)
    parts.armR.add(parts.snackGroup)

    // 胸前翻开的书（仅在坐沙发看书时显示）
    parts.bookGroup = this._buildOpenBookGroup()
    parts.bookGroup.position.set(0, 0.80, 0.30)
    parts.bookGroup.rotation.x = -0.34
    group.add(parts.bookGroup)

    // 4. Q版手办风格圆润 3D 头部：立体五官、高光双瞳、微笑、4种3D发型、主控皇冠
    parts.head = new T.Group()
    parts.head.position.set(0, 1.16, 0)
    group.add(parts.head)
    // 圆润头部（28x22分段光滑球体）
    this._mesh(parts.head, this.gHeadSphere, skin, {
      y: 0.20, sx: 1.03, sy: 0.96, sz: 0.99, rough: 0.56,
    })
    // 左右对称圆耳 & 小鼻头
    this._sphere(parts.head, skin, -0.185, 0.19, 0, 0.044, { sx: 0.055, sy: 0.082, sz: 0.05, rough: 0.58, cast: false })
    this._sphere(parts.head, skin, 0.185, 0.19, 0, 0.044, { sx: 0.055, sy: 0.082, sz: 0.05, rough: 0.58, cast: false })
    this._sphere(parts.head, darken(skin, 0.08), 0, 0.182, 0.182, 0.022, { rough: 0.55, cast: false })
    // 亮泽黑眸 + 纯白高光反光点 + 弯眉 + 腮红 + 微笑
    for (const ex of [-0.066, 0.066]) {
      this._sphere(parts.head, "#0f172a", ex, 0.208, 0.165, 0.026, { rough: 0.08, metal: 0.15, cast: false })
      this._sphere(parts.head, "#ffffff", ex + 0.008, 0.22, 0.188, 0.0085, { emissive: "#ffffff", ei: 0.55, cast: false })
      this._box(parts.head, hair, ex, 0.258, 0.165, 0.055, 0.014, 0.015, { rz: ex < 0 ? 0.08 : -0.08, cast: false })
      this._sphere(parts.head, "#f9a8d4", ex * 1.55, 0.162, 0.152, 0.026, { sx: 0.055, sy: 0.028, sz: 0.018, cast: false })
    }
    this._box(parts.head, "#9f1239", 0, 0.138, 0.172, 0.055, 0.013, 0.012, { cast: false })

    // 贴合头型的 3D 半球发冠 + 差异化发型细节
    this._mesh(parts.head, this.gHairCap, hair, {
      y: 0.205, sx: 1.04, sy: 1.01, sz: 1.03, rx: -0.22, rough: 0.78,
    })
    this._sphere(parts.head, hair, 0, 0.21, -0.09, 0.165, { sx: 0.34, sy: 0.28, sz: 0.24, rough: 0.78 })
    const hairStyle = seed % 4
    if (hairStyle === 0) {
      // 蓬松前刘海
      for (const [bx, by, br] of [[-0.08, 0.315, 0.068], [0, 0.325, 0.075], [0.08, 0.31, 0.066]]) {
        this._sphere(parts.head, hair, bx, by, 0.115, br, { rough: 0.76, cast: false })
      }
    } else if (hairStyle === 1) {
      // 潮流侧分翘发
      this._sphere(parts.head, hair, -0.06, 0.365, 0.06, 0.075, { sx: 0.2, sy: 0.11, sz: 0.16, rz: 0.25, rough: 0.76, cast: false })
      this._sphere(parts.head, hair, 0.09, 0.33, 0.08, 0.06, { sx: 0.14, sy: 0.1, sz: 0.14, rough: 0.76, cast: false })
    } else if (hairStyle === 2) {
      // 脑后丸子头 + 品牌色发圈
      this._sphere(parts.head, hair, 0, 0.32, -0.175, 0.085, { rough: 0.76 })
      this._mesh(parts.head, this.gTorus, clothing, {
        y: 0.31, z: -0.155, rx: 0.4, sx: 0.24, sy: 0.24, sz: 0.24, cast: false,
      })
    } else {
      // 软萌卷发轮廓
      for (let i = 0; i < 5; i++) {
        const a = -0.9 + i * 0.45
        this._sphere(parts.head, hair, Math.sin(a) * 0.16, 0.325, Math.cos(a) * 0.14, 0.058, { rough: 0.8, cast: false })
      }
    }

    // 配件：皇冠主控戴精细金属宝石皇冠；其余选配圆框眼镜或发光耳罩耳机
    if (a.isSupervisor) {
      this._cyl(parts.head, "#fbbf24", 0, 0.415, 0, 0.125, 0.048, {
        emissive: "#f59e0b", ei: 0.4, metal: 0.82, rough: 0.22, cast: false,
      })
      const gems = ["#ef4444", "#38bdf8", "#a855f7", "#22c55e", "#f97316"]
      const prongs = [[-0.085, 0.06], [0.085, 0.06], [0, -0.1], [-0.085, -0.05], [0.085, -0.05]]
      for (let i = 0; i < prongs.length; i++) {
        const [cx, cz] = prongs[i]
        this._cone(parts.head, "#fde047", cx, 0.468, cz, 0.028, 0.072, {
          emissive: "#f59e0b", ei: 0.38, metal: 0.85, cast: false,
        })
        this._sphere(parts.head, gems[i], cx, 0.505, cz, 0.016, {
          emissive: gems[i], ei: 0.85, cast: false,
        })
      }
    } else if (seed % 3 === 0) {
      // 细框圆眼镜
      this._mesh(parts.head, this.gTorus, "#1e293b", { x: -0.066, y: 0.208, z: 0.184, sx: 0.115, sy: 0.115, sz: 0.1, cast: false })
      this._mesh(parts.head, this.gTorus, "#1e293b", { x: 0.066, y: 0.208, z: 0.184, sx: 0.115, sy: 0.115, sz: 0.1, cast: false })
      this._box(parts.head, "#1e293b", 0, 0.214, 0.184, 0.042, 0.012, 0.012, { cast: false })
    } else if (seed % 3 === 1) {
      // 头戴式发声耳麦
      this._mesh(parts.head, this.gTorus, "#1e293b", { y: 0.22, sx: 0.58, sy: 0.64, sz: 0.35, cast: false })
      this._cyl(parts.head, clothing, -0.195, 0.19, 0, 0.058, 0.045, { rz: Math.PI / 2, metal: 0.45, cast: false })
      this._cyl(parts.head, clothing, 0.195, 0.19, 0, 0.058, 0.045, { rz: Math.PI / 2, metal: 0.45, cast: false })
    }

    // 收集内置 3D 骨骼节点（切换外部 .glb 角色时可整组隐藏/恢复）
    const builtinParts = [parts.legL, parts.legR, parts.head, parts.armL, parts.armR]
    group.children.forEach((ch) => {
      if (!builtinParts.includes(ch)) builtinParts.push(ch)
    })
    parts.builtinRoots = group.children.slice()

    // 可选外部 .glb 角色容器
    parts.avatarHost = new T.Group()
    parts.avatarHost.name = "avatar-glb-host"
    parts.avatarHost.visible = false
    group.add(parts.avatarHost)

    group.position.set(ENTRY[0], 0, ENTRY[1])
    group.rotation.y = 0
    // 直接渲染高精度 3D 手办角色组（独立材质与阴影），不再降级回方块 InstancedMesh
    group.visible = true
    const meshes = []
    group.traverse((mesh) => { if (mesh.isMesh) meshes.push(mesh) })
    this.workerGroup.add(group)
    return { group, parts, meshes }
  }

  AgentOfficeScene3D.prototype._resolveCharacterUrl = function (a) {
    if (this.avatarGlbUrl) return this.avatarGlbUrl
    if (a && a.isSupervisor) return "/models/characters/character-male-a.glb"
    const workerPool = [
      "/models/characters/character-male-b.glb",
      "/models/characters/character-female-a.glb",
      "/models/characters/character-female-b.glb",
    ]
    const seed = hashKey((a && (a.agent || a.key)) || "")
    return workerPool[seed % workerPool.length]
  }

  const GLB_ANIM_ALIASES = {
    walk: ["walk", "walking", "run", "jog", "stride"],
    sit: ["sit", "sitting", "chair", "type", "typing"],
    idle: ["idle", "stand", "standing", "breath", "breathing", "rest", "static"],
    "attack-melee-right": ["attack", "swing", "hit", "serve", "paddle", "wave", "punch"],
    "holding-right": ["hold", "drink", "coffee", "interact", "idle"],
    "interact-right": ["interact", "hold", "use", "pick", "idle"],
    "emote-yes": ["yes", "wave", "cheer", "nod", "happy", "agree"],
    "emote-no": ["no", "shake", "angry", "sad", "disagree"],
  }

  AgentOfficeScene3D.prototype._matchGlbAnimName = function (actions, candidates) {
    for (const cand of candidates) {
      if (actions.has(cand)) return cand
    }
    const lowerMap = new Map()
    for (const key of actions.keys()) {
      lowerMap.set(String(key).toLowerCase(), key)
    }
    for (const cand of candidates) {
      const lc = cand.toLowerCase()
      if (lowerMap.has(lc)) return lowerMap.get(lc)
    }
    for (const cand of candidates) {
      const keywords = GLB_ANIM_ALIASES[cand] || [cand.toLowerCase()]
      for (const kw of keywords) {
        for (const [lk, orig] of lowerMap.entries()) {
          if (lk.includes(kw)) return orig
        }
      }
    }
    return null
  }

  AgentOfficeScene3D.prototype._playGlbAnim = function (rt, targetName, opts) {
    if (!rt || !rt._glbActions || rt._glbActions.size === 0) return
    const o = opts || {}
    const fallbacks = o.fallbacks || ["idle", "static"]
    let chosenName = this._matchGlbAnimName(rt._glbActions, [targetName, ...fallbacks])
    if (!chosenName) chosenName = rt._glbActions.keys().next().value
    if (!chosenName) return

    const nextAction = rt._glbActions.get(chosenName)
    if (!nextAction) return
    if (typeof o.timeScale === "number") nextAction.timeScale = o.timeScale
    if (rt._glbCurrentAction === nextAction && rt._glbCurrentName === chosenName) return

    const prevAction = rt._glbCurrentAction
    nextAction.reset().play()
    if (prevAction && prevAction !== nextAction) {
      nextAction.crossFadeFrom(prevAction, o.fade == null ? 0.2 : o.fade, true)
    }
    rt._glbCurrentAction = nextAction
    rt._glbCurrentName = chosenName
  }

  AgentOfficeScene3D.prototype._syncPropVisibility = function (rt) {
    if (!rt) return
    const showPaddle = rt.mode === "stand" && rt.kind === "pingpong"
    const showBook = rt.mode === "sit" && rt.kind === "sofa"
    const showCup = rt.mode === "stand" && rt.kind === "coffee"
    const showSnack = rt.mode === "stand" && rt.kind === "vending"
    this._setPaddleVisible(rt, showPaddle)
    if (rt.parts) {
      if (rt.parts.bookGroup) rt.parts.bookGroup.visible = showBook
      if (rt.parts.cupGroup) rt.parts.cupGroup.visible = showCup
      if (rt.parts.snackGroup) rt.parts.snackGroup.visible = showSnack
    }
    if (rt._glbPaddleGroup) rt._glbPaddleGroup.visible = showPaddle
    if (rt._glbBookGroup) rt._glbBookGroup.visible = showBook
    if (rt._glbCupGroup) rt._glbCupGroup.visible = showCup
    if (rt._glbSnackGroup) rt._glbSnackGroup.visible = showSnack
  }

  AgentOfficeScene3D.prototype._updateGlbWorkerAnim = function (rt) {
    if (!rt || !rt._glbActive) return
    this._syncPropVisibility(rt)
    if (rt._glbBadgeMat && rt.parts && rt.parts.badge && rt.parts.badge.material) {
      const col = rt.parts.badge.material.color
      rt._glbBadgeMat.color.copy(col)
      rt._glbBadgeMat.emissive.copy(col)
    }
    if (rt.mode === "walk") {
      this._playGlbAnim(rt, "walk", { timeScale: 1.25, fallbacks: ["sprint", "idle"] })
    } else if (rt.mode === "sit") {
      const ts = rt.kind === "desk" ? (rt.data && rt.data.idle ? 0.72 : 1.0) : 0.45
      this._playGlbAnim(rt, "sit", { timeScale: ts, fallbacks: ["crouch", "idle"] })
    } else if (rt.kind === "pingpong") {
      this._playGlbAnim(rt, "attack-melee-right", { timeScale: 1.15, fallbacks: ["interact-right", "idle"] })
    } else if (rt.kind === "coffee") {
      this._playGlbAnim(rt, "holding-right", { timeScale: 0.9, fallbacks: ["interact-right", "idle"] })
    } else if (rt.kind === "vending" || rt.kind === "bookshelf") {
      this._playGlbAnim(rt, "interact-right", { timeScale: 0.85, fallbacks: ["holding-right", "idle"] })
    } else if (rt.data && rt.data.status === "waiting") {
      this._playGlbAnim(rt, "emote-yes", { timeScale: 1.0, fallbacks: ["idle"] })
    } else if (rt.data && rt.data.status === "error") {
      this._playGlbAnim(rt, "emote-no", { timeScale: 1.0, fallbacks: ["idle"] })
    } else {
      this._playGlbAnim(rt, "idle", { timeScale: 1.0, fallbacks: ["static"] })
    }
  }

  AgentOfficeScene3D.prototype._disposeWorkerGlb = function (rt) {
    if (!rt) return
    if (rt._glbMixer) {
      try { rt._glbMixer.stopAllAction() } catch (err) { /* noop */ }
      try {
        if (rt._glbModel && typeof rt._glbMixer.uncacheRoot === "function") {
          rt._glbMixer.uncacheRoot(rt._glbModel)
        }
      } catch (err) { /* noop */ }
    }
    if (rt._glbModel) {
      this._disposeObject3D(rt._glbModel, this._sharedGeo, this._sharedMat)
    }
    rt._glbModel = null
    rt._glbMixer = null
    rt._glbActions = null
    rt._glbCurrentAction = null
    rt._glbCurrentName = null
    rt._glbActive = false
    rt._glbPaddleGroup = null
    rt._glbBookGroup = null
    rt._glbCupGroup = null
    rt._glbSnackGroup = null
    rt._glbBadgeMat = null
    if (rt.parts && rt.parts.avatarHost) {
      rt.parts.avatarHost.clear()
      rt.parts.avatarHost.visible = false
    }
  }

  AgentOfficeScene3D.prototype._applyAvatarToRt = function (rt) {
    if (!rt || !rt.parts || !rt.parts.avatarHost) return
    const url = this._resolveCharacterUrl(rt.data)
    const host = rt.parts.avatarHost
    const roots = rt.parts.builtinRoots || []
    const setBuiltinVisible = (vis) => {
      for (const node of roots) {
        if (node !== host) node.visible = vis
      }
    }
    if (!url || !global.THREE_GLTFLoader) {
      this._disposeWorkerGlb(rt)
      rt._appliedGlbUrl = null
      setBuiltinVisible(true)
      return
    }
    if (rt._appliedGlbUrl === url && host.children.length > 0) return
    rt._appliedGlbUrl = url
    try {
      const loader = new global.THREE_GLTFLoader()
      loader.load(
        url,
        (gltf) => {
          if (this.disposed || rt._appliedGlbUrl !== url || !host.parent) {
            if (gltf && gltf.scene) {
              this._disposeObject3D(gltf.scene, this._sharedGeo, this._sharedMat)
            }
            return
          }
          if (!gltf || !gltf.scene) return
          const model = gltf.scene
          const box = new THREE.Box3().setFromObject(model)
          const size = new THREE.Vector3()
          const center = new THREE.Vector3()
          box.getSize(size)
          box.getCenter(center)
          const targetHeight = 1.48
          const scale = targetHeight / Math.max(0.01, size.y || Math.max(size.x, size.z))
          model.scale.setScalar(scale)
          model.position.set(-center.x * scale, -box.min.y * scale, -center.z * scale)
          model.traverse((n) => {
            if (n.isMesh) {
              n.castShadow = true
              n.receiveShadow = true
              if (n.material && typeof n.material.roughness === "number") {
                n.material.roughness = Math.max(0.5, n.material.roughness)
                n.material.metalness = 0.05
              }
            }
          })

          // 在骨骼节点上挂载皇冠 / 状态指示球 / 乒乓球拍
          const invS = 1 / scale
          const headNode = model.getObjectByName("head")
          const torsoNode = model.getObjectByName("torso")
          const armRightNode = model.getObjectByName("arm-right")

          if (rt.data && rt.data.isSupervisor && headNode) {
            const crown = new THREE.Group()
            crown.position.set(0, 0.335, 0)
            crown.scale.setScalar(invS)
            headNode.add(crown)
            this._cyl(crown, "#fbbf24", 0, 0.02, 0, 0.145, 0.048, {
              emissive: "#f59e0b", ei: 0.45, metal: 0.82, rough: 0.22, cast: false,
            })
            const gems = ["#ef4444", "#38bdf8", "#a855f7", "#22c55e", "#f97316"]
            const prongs = [[-0.095, 0.068], [0.095, 0.068], [0, -0.11], [-0.095, -0.055], [0.095, -0.055]]
            for (let i = 0; i < prongs.length; i++) {
              const [cx, cz] = prongs[i]
              this._cone(crown, "#fde047", cx, 0.075, cz, 0.03, 0.075, {
                emissive: "#f59e0b", ei: 0.4, metal: 0.85, cast: false,
              })
              this._sphere(crown, gems[i], cx, 0.115, cz, 0.017, {
                emissive: gems[i], ei: 0.85, cast: false,
              })
            }
          }

          if (torsoNode) {
            const stCol = STATUS_COLORS[(rt.data && rt.data.status) || "idle"] || STATUS_COLORS.idle
            const badgeMat = this._mat(stCol, { emissive: stCol, ei: 0.85 })
            const badgeBall = this._mesh(torsoNode, this.gSphere, null, {
              mat: badgeMat, x: -0.085, y: 0.08, z: 0.085,
              sx: 0.075 * invS, sy: 0.075 * invS, sz: 0.075 * invS, cast: false,
            })
            badgeBall.name = "glb-status-orb"
            rt._glbBadgeMat = badgeMat
          } else {
            rt._glbBadgeMat = null
          }

          if (armRightNode) {
            const paddleGroup = new THREE.Group()
            paddleGroup.position.set(0, -0.15, 0.04)
            paddleGroup.rotation.set(0.35, 0, 0.12)
            paddleGroup.scale.setScalar(invS)
            paddleGroup.visible = false
            armRightNode.add(paddleGroup)
            this._box(paddleGroup, "#7c2d12", 0, 0, 0, 0.03, 0.022, 0.13, { cast: false })
            this._cyl(paddleGroup, "#dc2626", 0, 0, 0.12, 0.09, 0.022, { cast: false })
            this._cyl(paddleGroup, "#0f172a", 0, 0, 0.12, 0.094, 0.014, { cast: false })
            rt._glbPaddleGroup = paddleGroup

            const cupGroup = this._buildCupProp()
            cupGroup.position.set(0, -0.14, 0.05)
            cupGroup.scale.setScalar(invS)
            armRightNode.add(cupGroup)
            rt._glbCupGroup = cupGroup

            const snackGroup = this._buildSnackProp()
            snackGroup.position.set(0, -0.14, 0.05)
            snackGroup.scale.setScalar(invS)
            armRightNode.add(snackGroup)
            rt._glbSnackGroup = snackGroup
          } else {
            rt._glbPaddleGroup = null
            rt._glbCupGroup = null
            rt._glbSnackGroup = null
          }

          if (torsoNode) {
            const bookGroup = this._buildOpenBookGroup()
            bookGroup.position.set(0, 0.01, 0.21 * invS)
            bookGroup.rotation.x = -0.32
            bookGroup.scale.setScalar(invS)
            torsoNode.add(bookGroup)
            rt._glbBookGroup = bookGroup
          } else {
            rt._glbBookGroup = null
          }

          this._disposeWorkerGlb(rt)
          rt._glbModel = model
          host.add(model)
          host.visible = true
          setBuiltinVisible(false)
          rt._glbActive = true

          if (Array.isArray(gltf.animations) && gltf.animations.length > 0) {
            const mixer = new THREE.AnimationMixer(model)
            const actions = new Map()
            for (const clip of gltf.animations) {
              actions.set(clip.name, mixer.clipAction(clip))
            }
            rt._glbMixer = mixer
            rt._glbActions = actions
            rt._glbCurrentAction = null
            rt._glbCurrentName = null
            this._updateGlbWorkerAnim(rt)
          } else {
            rt._glbMixer = null
            rt._glbActions = null
          }
        },
        undefined,
        () => {
          // .glb 加载失败自动回退到内置精致 3D 手办模型
          this._disposeWorkerGlb(rt)
          setBuiltinVisible(true)
        }
      )
    } catch (err) {
      rt._glbMixer = null
      rt._glbActions = null
      rt._glbActive = false
      host.clear()
      host.visible = false
      setBuiltinVisible(true)
    }
  }

  AgentOfficeScene3D.prototype.setAvatarGlbUrl = function (url) {
    const clean = typeof url === "string" && url.trim() ? url.trim() : null
    if (clean === this.avatarGlbUrl) return this
    this.avatarGlbUrl = clean
    for (const rt of this._map.values()) {
      this._applyAvatarToRt(rt)
    }
    return this
  }

  AgentOfficeScene3D.prototype._syncWorkerInstances = function () {
    // 人物已切换为高精度多几何体直接渲染；清理可能残留的旧批量实例即可
    if (this._workerBatches && this._workerBatches.size > 0) {
      for (const batch of this._workerBatches.values()) {
        if (this.workerGroup) this.workerGroup.remove(batch)
        try { batch.dispose() } catch (err) { /* noop */ }
      }
      this._workerBatches.clear()
    }
  }

  function isFreeRoamStatus(status) {
    const s = String(status || "").toLowerCase()
    return !s || s === "idle" || s === "done"
  }

  AgentOfficeScene3D.prototype._hasProp = function (prop) {
    return Array.isArray(this.theme && this.theme.props) && this.theme.props.includes(prop)
  }

  AgentOfficeScene3D.prototype._isValidFreeRoamKind = function (kind) {
    if (kind === "desk" || kind === "sofa" || kind === "wander") return true
    if (kind === "pingpong" || kind === "coffee" || kind === "vending" || kind === "bookshelf") {
      return this._hasProp(kind)
    }
    return false
  }

  AgentOfficeScene3D.prototype._countTakenKind = function (kind) {
    let n = 0
    for (const id of this._taken.keys()) {
      const sp = SPOT_BY_ID.get(id)
      if (sp && sp.kind === kind) n++
    }
    return n
  }

  AgentOfficeScene3D.prototype._pickRandomFreeRoamKind = function (excludeKind) {
    const candidates = [{ kind: "desk", weight: 22 }, { kind: "sofa", weight: 22 }]
    if (this._hasProp("pingpong")) {
      const takenPP = this._countTakenKind("pingpong")
      if (takenPP < SPOTS.pingpong.length) {
        candidates.push({ kind: "pingpong", weight: takenPP === 1 ? 34 : 20 })
      }
    }
    if (this._hasProp("coffee") && this._countTakenKind("coffee") < SPOTS.coffee.length) {
      candidates.push({ kind: "coffee", weight: 18 })
    }
    if (this._hasProp("vending") && this._countTakenKind("vending") < SPOTS.vending.length) {
      candidates.push({ kind: "vending", weight: 18 })
    }
    if (this._hasProp("bookshelf") && this._countTakenKind("bookshelf") < SPOTS.bookshelf.length) {
      candidates.push({ kind: "bookshelf", weight: 16 })
    }
    let pool = excludeKind ? candidates.filter((c) => c.kind !== excludeKind) : candidates
    if (pool.length === 0) pool = candidates
    let total = 0
    for (const c of pool) total += c.weight
    let r = Math.random() * total
    for (const c of pool) {
      r -= c.weight
      if (r <= 0) return c.kind
    }
    return pool[pool.length - 1].kind
  }

  AgentOfficeScene3D.prototype._scheduleNextRoam = function (rt, shortDelay) {
    if (!rt) return
    const delay = shortDelay ? (3 + Math.random() * 4.5) : (9 + Math.random() * 11)
    rt.nextRoamAt = this._anim + delay
  }

  AgentOfficeScene3D.prototype._preferredKindForAgent = function (a, existingSpot, pingpongSlotsLeft, coffeeSlotsLeft) {
    const status = String((a && a.status) || "").toLowerCase()
    if (isFreeRoamStatus(status)) {
      if (existingSpot && this._isValidFreeRoamKind(existingSpot.kind)) return existingSpot.kind
      return this._pickRandomFreeRoamKind(null)
    }
    return spotKindForStatus(status)
  }

  AgentOfficeScene3D.prototype._freeSpot = function (kind, key, current, randomize) {
    const order = [kind, ...(FALLBACKS[kind] || [])]
    for (const k of [...new Set([...order, ...Object.keys(POOLS)])]) {
      if ((k === "pingpong" && !this._hasProp("pingpong")) ||
          (k === "coffee" && !this._hasProp("coffee")) ||
          (k === "vending" && !this._hasProp("vending")) ||
          (k === "bookshelf" && !this._hasProp("bookshelf"))) {
        continue
      }
      const pool = POOLS[k]
      if (!pool || pool.length === 0) continue
      const start = randomize ? Math.floor(Math.random() * pool.length) : (hashKey(key) % pool.length)
      for (let i = 0; i < pool.length; i++) {
        const p = pool[(start + i) % pool.length]
        if (randomize) {
          if (p !== current && !this._taken.has(p.id)) return p
        } else if (p === current || !this._taken.has(p.id)) {
          return p
        }
      }
    }
    return null
  }

  AgentOfficeScene3D.prototype._takeSpot = function (rt, spot) {
    if (rt.spot && rt.spot !== spot && this._taken.get(rt.spot.id) === rt.key) this._taken.delete(rt.spot.id)
    rt.spot = spot
    rt.kind = spot ? spot.kind : "wander"
    if (spot) this._taken.set(spot.id, rt.key)
  }

  AgentOfficeScene3D.prototype._arrive = function (rt) {
    if (rt.leaving) {
      rt.mode = "stand"
      rt.route = null
      rt.walkIndex = 0
      rt.walkT = 0
      rt.group.position.set(rt.pos.x, 0, rt.pos.z)
      return
    }
    const spot = rt.spot
    if (!spot) { rt.mode = "stand"; return }
    rt.pos.x = spot.x
    rt.pos.z = spot.z
    rt.group.position.set(spot.x, 0, spot.z)
    if (spot.kind === "desk" || spot.kind === "sofa") {
      rt.mode = "sit"
      rt.group.position.y = -0.14
      rt.group.rotation.y = faceAngle(spot.face)
    } else {
      rt.mode = "stand"
      rt.group.position.y = 0
      rt.group.rotation.y = faceAngle(spot.face)
    }
    rt.arrivedAt = this._anim
    rt.route = null
    rt.walkIndex = 0
    rt.walkT = 0
    if (isFreeRoamStatus(rt.data && rt.data.status)) {
      this._scheduleNextRoam(rt, false)
    } else {
      rt.nextRoamAt = null
    }
    this._setPose(rt)
  }

  AgentOfficeScene3D.prototype._startRoute = function (rt, route) {
    if (!Array.isArray(route) || route.length < 2) { this._arrive(rt); return }
    rt.route = route
    rt.walkIndex = 0
    rt.walkT = 0
    rt.mode = "walk"
    rt.group.position.y = 0
    this._syncPropVisibility(rt)
  }

  AgentOfficeScene3D.prototype._setPaddleVisible = function (rt, visible) {
    if (!rt || !rt.parts || !rt.parts.paddleMeshes) return
    for (const m of rt.parts.paddleMeshes) m.visible = !!visible
  }

  AgentOfficeScene3D.prototype._setPose = function (rt) {
    const p = rt.parts
    if (!p) return
    this._syncPropVisibility(rt)
    if (rt.mode === "walk") return
    if (rt.mode === "sit") {
      p.legL.rotation.x = -Math.PI / 2
      p.legR.rotation.x = -Math.PI / 2
      p.legL.rotation.z = 0
      p.legR.rotation.z = 0
      if (rt.kind === "sofa") {
        // 坐沙发捧书阅读姿态
        p.head.rotation.set(0.24, 0, 0)
        p.armL.rotation.set(-0.85, 0, 0.14)
        p.armR.rotation.set(-0.85, 0, -0.14)
      } else {
        // 工位打电脑姿态（工作态与自由休闲态均操作键盘）
        p.head.rotation.set(0.02, 0, 0)
        p.armL.rotation.set(-1.02, 0, -0.12)
        p.armR.rotation.set(-1.02, 0, 0.12)
      }
      return
    }
    p.legL.rotation.x = 0
    p.legR.rotation.x = 0
    p.legL.rotation.z = 0
    p.legR.rotation.z = 0
    if (rt.kind === "pingpong") {
      p.armL.rotation.set(-0.35, 0, 0.18)
      p.armR.rotation.set(-0.95, 0, -0.16)
      p.head.rotation.set(0.08, 0, 0)
      return
    }
    if (rt.kind === "vending" || rt.kind === "bookshelf") {
      p.armL.rotation.set(0.06, 0, 0.08)
      p.armR.rotation.set(-0.72, 0, -0.14)
      p.head.rotation.set(0, 0, 0)
      return
    }
    if (rt.data.status === "waiting") {
      p.armL.rotation.set(-0.15, 0, 0.12)
      p.armR.rotation.set(0, 0, -2.35)
      p.head.rotation.set(-0.05, 0, 0)
    } else if (rt.data.status === "error") {
      p.armL.rotation.set(-2.5, 0, 0.2)
      p.armR.rotation.set(-2.5, 0, -0.2)
      p.head.rotation.set(0.28, 0, 0)
    } else {
      p.armL.rotation.set(0.06, 0, 0.06)
      p.armR.rotation.set(0.06, 0, -0.06)
      p.head.rotation.set(0, 0, 0)
    }
  }

  AgentOfficeScene3D.prototype._animate = function (rt) {
    const p = rt.parts
    if (!p) return
    const t = this._anim
    if (rt._glbActive) {
      rt.group.position.y = rt.mode === "sit" ? 0.08 : 0
      this._updateGlbWorkerAnim(rt)
      return
    }
    this._syncPropVisibility(rt)
    if (rt.mode === "walk") {
      const swing = Math.sin(t * 10 + rt.phase)
      p.legL.rotation.x = swing * 0.62
      p.legR.rotation.x = -swing * 0.62
      p.armL.rotation.x = -swing * 0.48
      p.armR.rotation.x = swing * 0.48
      p.armL.rotation.z = 0.04
      p.armR.rotation.z = -0.04
      p.head.rotation.set(0, 0, 0)
      rt.group.position.y = Math.abs(Math.sin(t * 10 + rt.phase)) * 0.035
      return
    }
    rt.group.position.y = rt.mode === "sit" ? -0.14 : 0
    if (rt.mode === "sit") {
      if (rt.kind === "sofa") {
        // 坐沙发看书：低头浏览书页，手微微翻页
        p.head.rotation.set(0.24 + Math.sin(t * 1.1 + rt.phase) * 0.04, Math.sin(t * 0.8 + rt.phase) * 0.12, 0)
        p.armL.rotation.set(-0.85, 0, 0.14)
        p.armR.rotation.set(-0.85 + Math.sin(t * 1.4 + rt.phase) * 0.04, 0, -0.14)
      } else {
        // 坐在工位打电脑（空闲自由模式下以轻松节奏浏览敲击，工作态高频打字）
        const freq = rt.data.idle ? 5.2 : 8.5
        const amp = rt.data.idle ? 0.09 : 0.14
        const type = Math.sin(t * freq + rt.phase)
        p.armL.rotation.set(-1.02 + type * amp, 0, -0.12)
        p.armR.rotation.set(-1.02 - type * amp, 0, 0.12)
        p.head.rotation.set(0.02 + Math.sin(t * 2.1 + rt.phase) * 0.03, Math.sin(t * 0.9 + rt.phase) * 0.05, 0)
      }
      return
    }
    // standing at pingpong table: animated by _updatePingPong when paired
    if (rt.kind === "pingpong") {
      if (!rt._pingpongDriven) {
        // solo relaxed paddle bounce practice
        const bounce = Math.sin(t * 5.2 + rt.phase)
        p.armR.rotation.set(-1.12 + bounce * 0.18, 0, -0.15)
        p.armL.rotation.set(-0.28, 0, 0.14)
        p.head.rotation.set(0.1 + bounce * 0.04, 0, 0)
        rt.group.position.y = Math.abs(Math.sin(t * 2.6 + rt.phase)) * 0.025
      }
      p.legL.rotation.x = 0.08
      p.legR.rotation.x = -0.08
      return
    }
    // standing: waiting waves, errors hold their head, everyone breathes
    const breathe = Math.sin(t * 1.8 + rt.phase) * 0.015
    rt.group.position.y = breathe
    if (rt.data.status === "waiting") {
      p.armR.rotation.z = -2.35 + Math.sin(t * 5.2 + rt.phase) * 0.28
      p.armR.rotation.x = -0.1
      p.armL.rotation.set(0.05, 0, 0.08)
      p.head.rotation.set(Math.sin(t * 2.2) * 0.04, 0, 0)
    } else if (rt.data.status === "error") {
      p.armL.rotation.set(-2.5 + Math.sin(t * 2.4) * 0.05, 0, 0.2)
      p.armR.rotation.set(-2.5 + Math.sin(t * 2.4 + 1) * 0.05, 0, -0.2)
      p.head.rotation.set(0.28, 0, 0)
    } else if (rt.kind === "coffee") {
      p.armR.rotation.set(-0.78 + Math.sin(t * 1.9 + rt.phase) * 0.22, 0, -0.18)
      p.armL.rotation.set(0.06, 0, 0.08)
      p.head.rotation.set(0.05 + Math.sin(t * 1.9 + rt.phase) * 0.04, 0, 0)
    } else if (rt.kind === "vending") {
      // 在零售机前按选按钮并拿取饮料零食
      const pick = Math.sin(t * 2.4 + rt.phase)
      p.armR.rotation.set(-0.88 + pick * 0.26, 0, -0.14)
      p.armL.rotation.set(0.06, 0, 0.08)
      p.head.rotation.set(0.02 + Math.sin(t * 1.5 + rt.phase) * 0.06, Math.sin(t * 1.1 + rt.phase) * 0.1, 0)
    } else if (rt.kind === "bookshelf") {
      // 在书架前抬手挑书与上下左右扫视书架
      p.armR.rotation.set(-0.55 + Math.sin(t * 1.7 + rt.phase) * 0.24, 0, -0.12)
      p.armL.rotation.set(0.06, 0, 0.08)
      p.head.rotation.set(-0.04 + Math.sin(t * 1.3 + rt.phase) * 0.1, Math.sin(t * 0.9 + rt.phase) * 0.18, 0)
    } else {
      p.armL.rotation.set(0.06 + Math.sin(t * 1.8) * 0.03, 0, 0.06)
      p.armR.rotation.set(0.06 - Math.sin(t * 1.8) * 0.03, 0, -0.06)
      p.head.rotation.set(Math.sin(t * 1.6 + rt.phase) * 0.025, 0, 0)
    }
    p.legL.rotation.x = 0
    p.legR.rotation.x = 0
  }

  AgentOfficeScene3D.prototype._walk = function (rt, dt) {
    if (!rt.route || rt.walkIndex >= rt.route.length - 1) { this._arrive(rt); return }
    const target = rt.route[rt.walkIndex + 1]
    const dx = target[0] - rt.pos.x
    const dz = target[1] - rt.pos.z
    const dist = Math.hypot(dx, dz)
    if (dist < 1e-4) { rt.walkIndex++; return }
    const max = rt.speed * dt
    if (max >= dist) {
      rt.pos.x = target[0]
      rt.pos.z = target[1]
      rt.walkIndex++
      if (rt.walkIndex >= rt.route.length - 1) { this._arrive(rt); return }
    } else {
      rt.pos.x += (dx / dist) * max
      rt.pos.z += (dz / dist) * max
    }
    rt.group.position.set(rt.pos.x, Math.abs(Math.sin(this._anim * 10 + rt.phase)) * 0.035, rt.pos.z)
    rt.group.rotation.y = Math.atan2(dx, dz)
  }

  AgentOfficeScene3D.prototype.setAgents = function (list) {
    const arr = this._normalizeAgents(list)
    this.agents = arr
    this._pending = arr
    if (!this.available || !this.scene) return this
    const present = new Set(arr.map((a) => a.key))
    // Departing workers release reservations before replacements are seated.
    for (const [key, rt] of this._map) if (!present.has(key)) this._takeSpot(rt, null)
    for (const a of arr) {
      let rt = this._map.get(a.key)
      const freeRoam = isFreeRoamStatus(a.status)
      if (!rt) {
        const kind = freeRoam ? this._pickRandomFreeRoamKind(null) : spotKindForStatus(a.status)
        const spot = this._freeSpot(kind, a.key, null, freeRoam)
        const made = this._makeWorker(a)
        rt = {
          key: a.key, data: a, group: made.group, parts: made.parts, meshes: made.meshes,
          pos: { x: ENTRY[0], z: ENTRY[1] }, spot: null, kind: null,
          route: null, walkIndex: 0, walkT: 0, speed: 2.1 + (hashKey(a.key) % 30) / 100,
          mode: "walk", phase: (hashKey(a.key) % 100) / 18, leaving: false, at: this._anim,
          nextRoamAt: null,
        }
        this._map.set(a.key, rt)
        rt.lane = ((hashKey(a.key) % 7) - 3) * 0.07
        rt.speed = 2.1 + (hashKey(a.key) % 30) / 100
        this._takeSpot(rt, spot)
        this._startRoute(rt, spot ? laneRoute(spot.route, rt.lane) : dedupeRoute([ENTRY, [ENTRY[0] + 0.25, ENTRY[1]]]))
        if (rt.parts && rt.parts.badge) {
          rt.parts.badge.material = this._mat(STATUS_COLORS[a.status] || STATUS_COLORS.idle, { emissive: STATUS_COLORS[a.status] || STATUS_COLORS.idle, ei: 0.5 })
        }
        this._applyAvatarToRt(rt)
      } else {
        const wasLeaving = rt.leaving
        const prevStatus = rt.data && rt.data.status
        rt.data = a
        rt.leaving = false
        rt.group.scale.setScalar(1)
        rt.fade = 1
        // 自由活动态不打断当前正在进行的漫游或休闲；若刚从工作态转为自由态则安排几秒后开始自由漫游
        if (freeRoam) {
          if (!wasLeaving && rt.spot && this._isValidFreeRoamKind(rt.spot.kind)) {
            if (!isFreeRoamStatus(prevStatus)) this._scheduleNextRoam(rt, true)
          } else {
            const kind = this._pickRandomFreeRoamKind(null)
            const spot = this._freeSpot(kind, a.key, null, true)
            if (spot) {
              this._takeSpot(rt, spot)
              const route = laneRoute(connectRoute([rt.pos.x, rt.pos.z], spot.route), rt.lane || 0)
              this._startRoute(rt, route)
            }
          }
        } else {
          rt.nextRoamAt = null
          // 工作/等待/报错状态确定性优先覆盖
          const kind = spotKindForStatus(a.status)
          const curKindInvalid = rt.spot && rt.spot.kind !== kind
          if (wasLeaving || !rt.spot || curKindInvalid) {
            const spot = this._freeSpot(kind, a.key, rt.spot, false)
            if (spot && (wasLeaving || spot !== rt.spot)) {
              this._takeSpot(rt, spot)
              const route = laneRoute(connectRoute([rt.pos.x, rt.pos.z], spot.route), rt.lane || 0)
              this._startRoute(rt, route)
            }
          }
        }
        if (rt.parts && rt.parts.badge) {
          rt.parts.badge.material = this._mat(STATUS_COLORS[a.status] || STATUS_COLORS.idle, { emissive: STATUS_COLORS[a.status] || STATUS_COLORS.idle, ei: 0.5 })
        }
        this._applyAvatarToRt(rt)
      }
    }
    for (const [key, rt] of this._map) {
      if (present.has(key) || rt.leaving) continue
      rt.leaving = true
      rt.data = Object.assign({}, rt.data, { status: "done", idle: false })
      const route = exitRoute([rt.pos.x, rt.pos.z])
      this._startRoute(rt, route)
      rt.exitAt = this._anim + 8
    }
    this._syncWorkerInstances()
    return this
  }

  const STATUS_COLORS = {
    thinking: "#8b6cf6", executing: "#3b82f6", replying: "#10b981",
    waiting: "#f59e0b", done: "#22a35a", error: "#ef4444", idle: "#9ca3af",
  }

  AgentOfficeScene3D.prototype._updatePingPong = function (dt) {
    const pp = this._pingpongState
    if (!pp) return
    let leftPlayer = null, rightPlayer = null
    for (const rt of this._map.values()) {
      rt._pingpongDriven = false
      if (rt.leaving || rt.mode !== "stand" || !rt.spot || rt.spot.kind !== "pingpong") continue
      if (rt.spot.id === "pingpong-0") leftPlayer = rt
      else if (rt.spot.id === "pingpong-1") rightPlayer = rt
    }
    const activeCount = (leftPlayer ? 1 : 0) + (rightPlayer ? 1 : 0)
    if (pp.tablePaddles) pp.tablePaddles.visible = activeCount === 0
    if (activeCount === 0) {
      pp.active = false
      if (pp.ball) pp.ball.position.set(pp.centerX - 0.35, pp.tableY + 0.04, pp.centerZ + 0.08)
      return
    }
    pp.active = true
    pp.clock += dt
    if (leftPlayer && rightPlayer) {
      leftPlayer._pingpongDriven = true
      rightPlayer._pingpongDriven = true
      const halfPeriod = 1.05
      const fullPeriod = halfPeriod * 2
      const rallyT = (pp.clock % fullPeriod) / halfPeriod // 0..2: 0..1 L->R, 1..2 R->L
      const dir = rallyT < 1 ? 1 : -1
      const u = dir === 1 ? rallyT : rallyT - 1 // 0..1 flight progress
      const rallyIdx = Math.floor(pp.clock / halfPeriod)
      const zStart = pp.centerZ + Math.sin(rallyIdx * 2.3) * 0.36
      const zEnd = pp.centerZ + Math.sin((rallyIdx + 1) * 2.3) * 0.36
      const xStart = pp.centerX + (dir === 1 ? -1.16 : 1.16)
      const xEnd = pp.centerX + (dir === 1 ? 1.16 : -1.16)
      const bx = xStart + (xEnd - xStart) * u
      const bz = zStart + (zEnd - zStart) * u
      // realistic 2-phase arc: cross net before u=0.68, bounce on opponent's side at u=0.68, rise to paddle
      const bounceU = 0.68
      let by
      if (u <= bounceU) {
        const s = u / bounceU
        by = 1.02 * (1 - s) + (pp.tableY + 0.038) * s + Math.sin(s * Math.PI) * 0.25
      } else {
        const s = (u - bounceU) / (1 - bounceU)
        by = (pp.tableY + 0.038) + Math.sin(s * Math.PI * 0.55) * 0.22
      }
      if (pp.ball) pp.ball.position.set(bx, by, bz)
      // animate players' footwork + forehand paddle swing
      const drivePlayer = (rt, isLeft) => {
        const targetZ = isLeft
          ? (dir === 1 ? zStart : zEnd)
          : (dir === -1 ? zStart : zEnd)
        const clampedZ = clamp(targetZ, pp.centerZ - 0.5, pp.centerZ + 0.5)
        rt.pos.z += (clampedZ - rt.pos.z) * Math.min(1, dt * 6)
        rt.group.position.set(rt.pos.x, Math.abs(Math.sin(pp.clock * 5.2 + rt.phase)) * 0.025, rt.pos.z)
        if (rt._glbActive) {
          this._updateGlbWorkerAnim(rt)
          return
        }
        const p = rt.parts
        if (!p) return
        const hitPhase = isLeft ? (dir === 1 ? u : 1 - u) : (dir === -1 ? u : 1 - u)
        const swingBoost = Math.exp(-Math.pow(hitPhase * 4.2, 2))
        p.armR.rotation.set(-1.05 - swingBoost * 0.55, (isLeft ? 1 : -1) * swingBoost * 0.65, -0.22 - swingBoost * 0.25)
        p.armL.rotation.set(-0.35, 0, 0.22)
        p.head.rotation.x = 0.08
        p.head.rotation.z = clamp((bz - rt.pos.z) * 0.16, -0.2, 0.2)
      }
      drivePlayer(leftPlayer, true)
      drivePlayer(rightPlayer, false)
    } else {
      // single idle player doing solo ball-bounce practice
      const solo = leftPlayer || rightPlayer
      if (solo && pp.ball) {
        const s = Math.abs(Math.sin(pp.clock * 4.2))
        const px = solo.spot.id === "pingpong-0" ? pp.centerX - 0.92 : pp.centerX + 0.92
        pp.ball.position.set(px, pp.tableY + 0.16 + s * 0.26, pp.centerZ + 0.12)
      }
    }
  }

  AgentOfficeScene3D.prototype._updateWorkers = function (dt) {
    const dead = []
    this._updatePingPong(dt)
    for (const rt of this._map.values()) {
      if (!rt.group) continue
      if (rt._glbMixer) rt._glbMixer.update(dt)
      if (rt.mode === "walk") {
        this._walk(rt, dt)
      } else if (!rt.leaving && isFreeRoamStatus(rt.data && rt.data.status)) {
        if (rt.nextRoamAt == null) {
          this._scheduleNextRoam(rt, true)
        } else if (this._anim >= rt.nextRoamAt) {
          const nextKind = this._pickRandomFreeRoamKind(rt.kind)
          const spot = this._freeSpot(nextKind, rt.key, null, true)
          if (spot && spot !== rt.spot) {
            this._takeSpot(rt, spot)
            const route = laneRoute(connectRoute([rt.pos.x, rt.pos.z], spot.route), rt.lane || 0)
            this._startRoute(rt, route)
          } else {
            this._scheduleNextRoam(rt, true)
          }
        }
      }
      this._animate(rt)
      if (rt.leaving && !rt.route && rt.mode !== "walk") {
        rt.fade = (rt.fade == null ? 1 : rt.fade) - dt * 2.2
        rt.group.scale.setScalar(Math.max(0.001, rt.fade * 0.7 + 0.3))
        if (rt.fade <= 0) dead.push(rt.key)
      }
    }
    for (const key of dead) {
      const rt = this._map.get(key)
      if (!rt) continue
      if (rt.spot && this._taken.get(rt.spot.id) === key) this._taken.delete(rt.spot.id)
      this._disposeWorkerGlb(rt)
      this.workerGroup.remove(rt.group)
      this._map.delete(key)
      if (this.selected === key) this.selected = null
    }
    this._syncWorkerInstances()
    if (this._ring) {
      const rt = this.selected ? this._map.get(this.selected) : null
      this._ring.visible = !!rt
      if (rt) {
        this._ring.position.set(rt.pos.x, 0.04, rt.pos.z)
        const pulse = 1 + Math.sin(this._anim * 4) * 0.06
        this._ring.scale.set(pulse, 1, pulse)
        this._ring.rotation.z = this._anim * 0.5
      }
    }
  }

  // ---------------------------------------------------------------------
  // camera, canvas, input, time and anchors
  // ---------------------------------------------------------------------

  AgentOfficeScene3D.prototype._applyCamera = function () {
    if (!this.camera) return
    const radius = 30
    const sp = Math.sin(this.polar), cp = Math.cos(this.polar)
    const x = this.target.x + radius * sp * Math.sin(this.azimuth)
    const z = this.target.z + radius * sp * Math.cos(this.azimuth)
    const y = this.target.y + radius * cp
    this.camera.position.set(x, y, z)
    this.camera.up.set(0, 1, 0)
    this.camera.lookAt(this.target)
    this.camera.zoom = this.zoom
    const aspect = this.width > 0 && this.height > 0 ? this.width / this.height : 1.5
    const span = 14.8
    this.camera.left = (-span * aspect) / 2
    this.camera.right = (span * aspect) / 2
    this.camera.top = span / 2
    this.camera.bottom = -span / 2
    this.camera.updateProjectionMatrix()
  }

  AgentOfficeScene3D.prototype.resize = function () {
    if (!this.available || !this.renderer || !this.canvas) return this
    let w = 0, h = 0
    try {
      if (this.canvas.getBoundingClientRect) {
        const r = this.canvas.getBoundingClientRect()
        w = Math.round(r.width)
        h = Math.round(r.height)
      }
      if (!w || !h) { w = this.canvas.clientWidth || 0; h = this.canvas.clientHeight || 0 }
      if (!w || !h) { w = this.width || 800; h = this.height || 600 }
    } catch (err) { w = this.width || 800; h = this.height || 600 }
    this.width = w
    this.height = h
    try {
      this.renderer.setPixelRatio(Math.min(this.dprCap, QUALITIES[this.quality].dpr, global.devicePixelRatio || 1))
      this.renderer.setSize(w, h, false)
    } catch (err) { /* keep the last size */ }
    this._applyCamera()
    return this
  }

  AgentOfficeScene3D.prototype._bind = function () {
    const canvas = this.canvas
    if (!canvas || typeof canvas.addEventListener !== "function") return
    const add = (target, type, fn, opts) => {
      target.addEventListener(type, fn, opts)
      this._listeners.push([target, type, fn, opts])
    }
    this._pointers = new Map()
    this._touchAction = canvas.style.touchAction
    canvas.style.touchAction = "none"
    this._onDown = (e) => {
      if (e.button != null && e.button !== 0) return
      if (!this._enabled || this._contextLost) return
      this._pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (this._pointers.size === 2) {
        const [a, b] = this._pointers.values()
        this._pinch = Math.hypot(a.x - b.x, a.y - b.y)
        this.dragged = true
      }
      this._drag = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false }
      if (this._pointers.size === 1) this.dragged = false
      if (canvas.setPointerCapture && e.pointerId != null) { try { canvas.setPointerCapture(e.pointerId) } catch (err) { /* noop */ } }
      canvas.style.cursor = "grabbing"
    }
    this._onMove = (e) => {
      if (!this._enabled || this._contextLost) return
      if (this._pointers.has(e.pointerId)) this._pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (this._pointers.size >= 2) {
        const [a, b] = this._pointers.values()
        const distance = Math.hypot(a.x - b.x, a.y - b.y)
        if (this._pinch > 0 && distance > 0) this.setZoom(this.zoom * distance / this._pinch)
        this._pinch = distance
        this.dragged = true
        if (this._drag) this._drag.moved = true
        return
      }
      if (!this._drag || (this._drag.id != null && e.pointerId != null && this._drag.id !== e.pointerId)) return
      const dx = e.clientX - this._drag.x
      const dy = e.clientY - this._drag.y
      this._drag.x = e.clientX
      this._drag.y = e.clientY
      if (Math.abs(dx) + Math.abs(dy) > 0) this._drag.moved = true
      this.azimuth = clamp(this.azimuth - dx * 0.007, 0.12, Math.PI / 2 - 0.12)
      this.polar = clampPolar(this.polar + dy * 0.006)
      this._applyCamera()
    }
    this._onUp = (e) => {
      if (!this._drag) return
      this.dragged = this.dragged || this._drag.moved === true
      this._pointers.delete(e.pointerId)
      this._pinch = 0
      const remaining = this._pointers.entries().next().value
      this._drag = remaining ? { id: remaining[0], x: remaining[1].x, y: remaining[1].y, moved: true } : null
      canvas.style.cursor = "grab"
      if (canvas.releasePointerCapture && e && e.pointerId != null) { try { canvas.releasePointerCapture(e.pointerId) } catch (err) { /* noop */ } }
    }
    this._onWheel = (e) => {
      if (!this._enabled || this._contextLost) return
      const dy = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? this.height : 1)
      if (!isFinite(dy)) return
      const zoom = clampZoom(this.zoom * Math.exp(-dy * 0.0012))
      if (zoom === this.zoom) return
      if (e.cancelable) e.preventDefault()
      this.zoom = zoom
      this._applyCamera()
    }
    this._onDouble = () => {
      this.azimuth = 0.82
      this.polar = 0.96
      this.zoom = 1.05
      this._applyCamera()
    }
    add(canvas, "webglcontextlost", (e) => {
      if (e.cancelable) e.preventDefault()
      this._contextLost = true
      this._stop()
    })
    add(canvas, "webglcontextrestored", () => {
      if (this.disposed) return
      this._contextLost = false
      this.error = null
      this.resize()
      this._start()
    })
    add(canvas, "pointerdown", this._onDown)
    add(canvas, "pointermove", this._onMove)
    add(canvas, "pointerup", this._onUp)
    add(canvas, "pointercancel", this._onUp)
    add(canvas, "wheel", this._onWheel, { passive: false })
    add(canvas, "dblclick", this._onDouble)
    add(canvas, "contextmenu", (e) => e.preventDefault())
    canvas.style.cursor = "grab"
    if (global.ResizeObserver && canvas) {
      try {
        this._ro = new global.ResizeObserver(() => this.resize())
        this._ro.observe(canvas)
      } catch (err) { this._ro = null }
    }
    if (global.addEventListener) {
      this._onWinResize = () => this.resize()
      global.addEventListener("resize", this._onWinResize)
      this._listeners.push([global, "resize", this._onWinResize])
    }
    if (global.document && global.document.addEventListener) {
      this._onVisibility = () => {
        this._hidden = !!global.document.hidden
        if (this._hidden) this._stop()
        else this._start()
      }
      global.document.addEventListener("visibilitychange", this._onVisibility)
      this._listeners.push([global.document, "visibilitychange", this._onVisibility])
    }
  }

  AgentOfficeScene3D.prototype._start = function () {
    if (!this.available || this.disposed || !this._enabled || this._contextLost || this._raf != null || this._hidden) return this
    if (typeof global.requestAnimationFrame !== "function") return this
    this._last = 0
    const generation = ++this._frameGeneration
    const tick = (now) => {
      if (generation !== this._frameGeneration) return
      this._raf = null
      if (!this.available || this.disposed || !this._enabled || this._contextLost || this._hidden) return
      this._raf = global.requestAnimationFrame(tick)
      if (!this._last) this._last = now
      const dt = Math.min(0.05, (now - this._last) / 1000)
      this._last = now
      this._anim += dt
      this._timeAcc += dt
      if (this._timeAcc > 15) { this._timeAcc = 0; this.refreshTime() }
      this._updateClock()
      this._updateDeskScreens(dt)
      this._updateDiyAnimations(dt)
      this._updateWorkers(dt)
      if (this.renderer && this.scene && this.camera) {
        try { this.renderer.render(this.scene, this.camera) }
        catch (err) {
          this.error = err instanceof Error ? err : new Error(String(err))
          this._stop()
          return
        }
      }
      if (this.onFrame) { try { this.onFrame(this.anchors()) } catch (err) { /* a broken tag must not stop the office */ } }
    }
    this._raf = global.requestAnimationFrame(tick)
    return this
  }

  AgentOfficeScene3D.prototype._stop = function () {
    this._frameGeneration++
    this._drag = null
    this._pinch = 0
    if (this.canvas && this.canvas.style) this.canvas.style.cursor = "grab"
    if (this._pointers) this._pointers.clear()
    if (this._raf != null && typeof global.cancelAnimationFrame === "function") {
      global.cancelAnimationFrame(this._raf)
    }
    this._raf = null
    return this
  }

  AgentOfficeScene3D.prototype.setSelected = function (key) {
    this.selected = key == null ? null : String(key)
    if (!this._ring && this.scene && THREE) {
      const m = this._mat("#ffffff", { emissive: this.theme.accent, ei: 1.2, rough: 0.4 })
      this._ring = new THREE.Mesh(this.gTorus, m)
      this._ring.rotation.x = -Math.PI / 2
      this._ring.position.y = 0.04
      this._ring.castShadow = false
      this._ring.receiveShadow = false
      this._ring.visible = false
      this.scene.add(this._ring)
    }
    return this
  }

  AgentOfficeScene3D.prototype.setScene = function (id) {
    if (!THEMES[id]) return this
    this.id = id
    this.theme = themeFor(id)
    if (this.available && this.scene) {
      this._buildEnvironment()
      if (this.agents.length) this.setAgents(this.agents)
      this._applyTime()
      if (this._ring) this._ring.material = this._mat("#ffffff", { emissive: this.theme.accent, ei: 1.2, rough: 0.4 })
    }
    return this
  }

  // ---------------------------------------------------------------------
  // custom DIY props builder & raycast floor picking
  // ---------------------------------------------------------------------

  AgentOfficeScene3D.prototype._disposeDiy = function () {
    if (this.diyGroup) this.diyGroup.clear()
    for (const g of this._diyGeo) { try { g.dispose() } catch (err) { /* noop */ } }
    for (const m of this._diyMat) { try { m.dispose() } catch (err) { /* noop */ } }
    for (const t of this._diyTex) { try { t.dispose() } catch (err) { /* noop */ } }
    this._diyGeo.clear()
    this._diyMat.clear()
    this._diyTex.clear()
    this._diyAnimators = []
    this._diyLampFixtures = []
  }

  AgentOfficeScene3D.prototype._makeDiyMaterial = function (color, style) {
    const col = colorToHex(color, "#38bdf8")
    let mat
    if (style === "metal") {
      mat = new THREE.MeshStandardMaterial({ color: col, metalness: 0.85, roughness: 0.22 })
    } else if (style === "glass") {
      mat = new THREE.MeshStandardMaterial({
        color: col, metalness: 0.1, roughness: 0.12, transparent: true, opacity: 0.56,
      })
    } else if (style === "neon") {
      mat = new THREE.MeshStandardMaterial({
        color: col, emissive: col, emissiveIntensity: 1.35, roughness: 0.28, metalness: 0.15,
      })
    } else {
      mat = new THREE.MeshStandardMaterial({ color: col, roughness: 0.72, metalness: 0.08 })
    }
    this._diyMat.add(mat)
    return mat
  }

  AgentOfficeScene3D.prototype._diyMesh = function (parent, geo, mat, opts) {
    const o = opts || {}
    const m = new THREE.Mesh(geo, mat)
    m.position.set(o.x || 0, o.y || 0, o.z || 0)
    m.scale.set(o.sx || 1, o.sy || 1, o.sz || 1)
    m.rotation.set(o.rx || 0, o.ry || 0, o.rz || 0)
    m.castShadow = o.cast !== false
    m.receiveShadow = o.receive !== false
    parent.add(m)
    return m
  }

  AgentOfficeScene3D.prototype._loadGlbInto = function (holder, url, fallbackColor) {
    const Loader = global.THREE_GLTFLoader
    if (!Loader || !url) {
      const wf = this._makeDiyMaterial(fallbackColor || "#38bdf8", "glass")
      this._diyMesh(holder, this.gBox, wf, { y: 0.5, sx: 0.8, sy: 1, sz: 0.8 })
      return
    }
    const applyModel = (gltfScene) => {
      if (this.disposed || !holder.parent) return
      const clone = gltfScene.clone(true)
      const box = new THREE.Box3().setFromObject(clone)
      const size = new THREE.Vector3()
      const center = new THREE.Vector3()
      box.getSize(size)
      box.getCenter(center)
      const maxDim = Math.max(0.001, size.x, size.y, size.z)
      const normScale = 1.2 / maxDim
      clone.scale.multiplyScalar(normScale)
      clone.position.set(-center.x * normScale, -box.min.y * normScale, -center.z * normScale)
      clone.traverse((n) => {
        if (n.isMesh) { n.castShadow = true; n.receiveShadow = true }
      })
      holder.clear()
      holder.add(clone)
    }
    const cached = this._glbCache.get(url)
    if (cached) {
      applyModel(cached)
      return
    }
    // subtle placeholder while loading
    const placeholder = this._makeDiyMaterial(fallbackColor || "#38bdf8", "glass")
    this._diyMesh(holder, this.gBox, placeholder, { y: 0.45, sx: 0.7, sy: 0.9, sz: 0.7 })
    try {
      const loader = new Loader()
      loader.load(
        url,
        (gltf) => {
          if (gltf && gltf.scene) {
            this._glbCache.set(url, gltf.scene)
            applyModel(gltf.scene)
          }
        },
        undefined,
        () => {
          /* keep glass placeholder if GLB fails to load */
        }
      )
    } catch (err) { /* noop */ }
  }

  AgentOfficeScene3D.prototype._buildDiyItemGroup = function (item) {
    const T = THREE
    const g = new T.Group()
    g.name = "diy:" + item.id
    const baseMat = this._makeDiyMaterial(item.color || "#38bdf8", item.material || "matte")
    const shape = item.shape || "box"
    const sx = clamp(Number(item.sx) || 1, 0.2, 5)
    const sy = clamp(Number(item.sy) || 1, 0.2, 5)
    const sz = clamp(Number(item.sz) || 1, 0.2, 5)
    const rotY = ((Number(item.rotationY) || 0) * Math.PI) / 180
    const px = clamp(Number(item.x) || 8, 0.2, ROOM.w - 0.2)
    const py = clamp(Number(item.y) || 0, 0, 4)
    const pz = clamp(Number(item.z) || 6, 0.2, ROOM.d - 0.2)

    const inner = new T.Group()
    g.add(inner)

    if (shape === "box") {
      this._diyMesh(inner, this.gBox, baseMat, { y: 0.4 })
    } else if (shape === "cylinder") {
      this._diyMesh(inner, this.gCyl, baseMat, { y: 0.45 })
    } else if (shape === "sphere") {
      this._diyMesh(inner, this.gSphere, baseMat, { y: 0.5 })
    } else if (shape === "cone") {
      this._diyMesh(inner, this.gCone, baseMat, { y: 0.5 })
    } else if (shape === "pyramid") {
      this._diyMesh(inner, this.gPyramid || this.gCone, baseMat, { y: 0.5 })
    } else if (shape === "torus") {
      this._diyMesh(inner, this.gTorus, baseMat, { y: 0.5, sx: 1.5, sy: 1.5, sz: 1.5 })
    } else if (shape === "server_rack") {
      const bodyMat = this._makeDiyMaterial("#111827", "metal")
      const glassMat = this._makeDiyMaterial(item.color || "#38bdf8", "glass")
      this._diyMesh(inner, this.gBox, bodyMat, { y: 0.9, sx: 0.72, sy: 1.8, sz: 0.68 })
      this._diyMesh(inner, glassMat, { y: 0.9, z: 0.35, sx: 0.62, sy: 1.66, sz: 0.02, cast: false })
      const leds = []
      for (let r = 0; r < 6; r++) {
        this._diyMesh(inner, this._makeDiyMaterial("#1f2937", "matte"), { y: 0.25 + r * 0.26, z: 0.04, sx: 0.6, sy: 0.16, sz: 0.55, cast: false })
        const ledMat = this._makeDiyMaterial(r % 2 === 0 ? (item.color || "#22c55e") : "#38bdf8", "neon")
        this._diyMesh(inner, ledMat, { x: -0.2 + (r % 3) * 0.12, y: 0.26 + r * 0.26, z: 0.365, sx: 0.05, sy: 0.03, sz: 0.02, cast: false })
        leds.push(ledMat)
      }
      this._diyAnimators.push({ type: "leds", mats: leds, phase: hashKey(item.id) % 10 })
    } else if (shape === "big_screen") {
      const standMat = this._makeDiyMaterial("#1e293b", "metal")
      this._diyMesh(inner, this.gBox, standMat, { y: 0.04, sx: 1.4, sy: 0.06, sz: 0.45 })
      this._diyMesh(inner, standMat, { x: -0.45, y: 0.52, sx: 0.07, sy: 0.96, sz: 0.07 })
      this._diyMesh(inner, standMat, { x: 0.45, y: 0.52, sx: 0.07, sy: 0.96, sz: 0.07 })
      this._diyMesh(inner, standMat, { y: 1.38, sx: 2.1, sy: 1.18, sz: 0.08 })
      const tex = this._texture(256, 144, (ctx, w, h) => {
        ctx.fillStyle = "#091122"; ctx.fillRect(0, 0, w, h)
        ctx.fillStyle = item.color || "#38bdf8"; ctx.fillRect(0, 0, w, 18)
        ctx.fillStyle = "#ffffff"; ctx.font = "bold 12px ui-sans-serif"; ctx.fillText("AGENT TELEMETRY", 10, 13)
        ctx.strokeStyle = item.color || "#38bdf8"; ctx.lineWidth = 3
        ctx.beginPath(); ctx.moveTo(14, 112); ctx.lineTo(66, 82); ctx.lineTo(120, 96); ctx.lineTo(176, 48); ctx.lineTo(240, 62); ctx.stroke()
        for (let b = 0; b < 5; b++) {
          ctx.fillStyle = b % 2 ? "#22c55e" : "#a78bfa"
          ctx.fillRect(18 + b * 46, 118, 30, 14)
        }
      })
      if (tex) this._diyTex.add(tex)
      const screenMat = new T.MeshBasicMaterial({ map: tex || null, color: "#ffffff", toneMapped: false })
      this._diyMat.add(screenMat)
      this._diyMesh(inner, this.gPlane, screenMat, { y: 1.38, z: 0.045, sx: 1.96, sy: 1.04, cast: false })
    } else if (shape === "cat_bed") {
      const cushionMat = this._makeDiyMaterial(item.color || "#94a3b8", "matte")
      const catMat = this._makeDiyMaterial("#f59e0b", "matte")
      const innerPadMat = this._makeDiyMaterial("#fef3c7", "matte")
      this._diyMesh(inner, this.gCyl, cushionMat, { y: 0.09, sx: 0.78, sy: 0.16, sz: 0.78 })
      this._diyMesh(inner, this.gCyl, innerPadMat, { y: 0.15, sx: 0.62, sy: 0.06, sz: 0.62, cast: false })
      // sleeping cat
      this._diyMesh(inner, this.gSphere, catMat, { x: -0.04, y: 0.25, z: 0.02, sx: 0.34, sy: 0.2, sz: 0.26 })
      this._diyMesh(inner, this.gSphere, catMat, { x: 0.14, y: 0.3, z: 0.04, sx: 0.2, sy: 0.18, sz: 0.2 })
      this._diyMesh(inner, this.gCone, catMat, { x: 0.12, y: 0.42, z: -0.02, sx: 0.06, sy: 0.08, sz: 0.06, cast: false })
      this._diyMesh(inner, this.gCone, catMat, { x: 0.18, y: 0.42, z: 0.08, sx: 0.06, sy: 0.08, sz: 0.06, cast: false })
      const tailPivot = new T.Group(); tailPivot.position.set(-0.2, 0.24, -0.04); inner.add(tailPivot)
      this._diyMesh(tailPivot, this.gCyl, catMat, { x: -0.1, y: 0.03, sx: 0.05, sy: 0.22, sz: 0.05, rz: 1.15, cast: false })
      this._diyAnimators.push({ type: "tail", node: tailPivot, phase: hashKey(item.id) % 10 })
    } else if (shape === "trophy") {
      const woodMat = this._makeDiyMaterial("#451a03", "matte")
      const goldMat = this._makeDiyMaterial(item.color || "#fbbf24", "metal")
      this._diyMesh(inner, this.gBox, woodMat, { y: 0.14, sx: 0.46, sy: 0.28, sz: 0.46 })
      this._diyMesh(inner, this.gCyl, goldMat, { y: 0.36, sx: 0.2, sy: 0.16, sz: 0.2 })
      this._diyMesh(inner, this.gCone, goldMat, { y: 0.62, sx: 0.38, sy: 0.42, sz: 0.38, rx: Math.PI })
      this._diyMesh(inner, this.gTorus, goldMat, { x: -0.2, y: 0.64, sx: 0.28, sy: 0.28, sz: 0.28, cast: false })
      this._diyMesh(inner, this.gTorus, goldMat, { x: 0.2, y: 0.64, sx: 0.28, sy: 0.28, sz: 0.28, cast: false })
    } else if (shape === "floor_lamp") {
      const poleMat = this._makeDiyMaterial("#1e293b", "metal")
      this._diyMesh(inner, this.gCyl, poleMat, { y: 0.03, sx: 0.42, sy: 0.05, sz: 0.42 })
      this._diyMesh(inner, this.gCyl, poleMat, { y: 0.92, sx: 0.05, sy: 1.75, sz: 0.05 })
      const shadeMat = new T.MeshStandardMaterial({
        color: item.color || "#fef3c7", emissive: "#000000", emissiveIntensity: 0, roughness: 0.45,
      })
      const bulbMat = new T.MeshStandardMaterial({
        color: "#d1d5db", emissive: "#000000", emissiveIntensity: 0, roughness: 0.2,
      })
      this._diyMat.add(shadeMat); this._diyMat.add(bulbMat)
      this._diyMesh(inner, this.gCone, shadeMat, { y: 1.78, sx: 0.48, sy: 0.34, sz: 0.48, cast: false })
      this._diyMesh(inner, this.gSphere, bulbMat, { y: 1.66, sx: 0.14, sy: 0.14, sz: 0.14, cast: false })
      this._diyLampFixtures.push({
        bulbMat, shadeMat, maxBulbEi: 1.6, maxShadeEi: 0.32, shadeGlow: item.color || "#ffe4b5",
      })
    } else if (shape === "glb") {
      this._loadGlbInto(inner, item.glbUrl, item.color)
    }

    g.position.set(px, py, pz)
    g.scale.set(sx, sy, sz)
    g.rotation.y = rotY
    if (item.animation === "spin" || item.animation === "float") {
      this._diyAnimators.push({
        type: item.animation,
        node: g,
        baseY: py,
        baseRot: rotY,
        phase: hashKey(item.id) % 10,
      })
    }
    return g
  }

  AgentOfficeScene3D.prototype.setCustomProps = function (items) {
    this._diyItems = Array.isArray(items) ? items.slice() : []
    if (!this.available || !this.diyGroup || !THREE) return this
    this._disposeDiy()
    for (const item of this._diyItems) {
      if (!item || typeof item !== "object" || item.visible === false) continue
      const child = this._buildDiyItemGroup(item)
      this.diyGroup.add(child)
    }
    this._applyLampFixtures(this._lampFactor || 0, this.theme, this.timeInfo)
    return this
  }

  AgentOfficeScene3D.prototype._updateDiyAnimations = function () {
    const t = this._anim
    for (const anim of this._diyAnimators || []) {
      if (anim.type === "spin" && anim.node) {
        anim.node.rotation.y = anim.baseRot + t * 0.85
      } else if (anim.type === "float" && anim.node) {
        anim.node.position.y = anim.baseY + Math.sin(t * 2.2 + anim.phase) * 0.12 + 0.1
      } else if (anim.type === "tail" && anim.node) {
        anim.node.rotation.y = Math.sin(t * 2.4 + anim.phase) * 0.32
      } else if (anim.type === "leds" && Array.isArray(anim.mats)) {
        for (let i = 0; i < anim.mats.length; i++) {
          anim.mats[i].emissiveIntensity = 0.5 + 0.9 * (0.5 + 0.5 * Math.sin(t * (3.5 + i * 0.8) + anim.phase))
        }
      }
    }
  }

  AgentOfficeScene3D.prototype.pickFloorPoint = function (px, py) {
    if (!this.available || !this.camera || !THREE || !THREE.Raycaster) return null
    const w = this.width || 1, h = this.height || 1
    const ndc = new THREE.Vector2((px / w) * 2 - 1, -(py / h) * 2 + 1)
    const ray = new THREE.Raycaster()
    ray.setFromCamera(ndc, this.camera)
    const floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0)
    const hit = new THREE.Vector3()
    if (!ray.ray.intersectPlane(floorPlane, hit)) return null
    return {
      x: Math.round(clamp(hit.x, 0.5, ROOM.w - 0.5) * 100) / 100,
      z: Math.round(clamp(hit.z, 0.5, ROOM.d - 0.5) * 100) / 100,
    }
  }

  AgentOfficeScene3D.prototype.setQuality = function (quality) {
    this.quality = QUALITIES[quality] ? quality : "high"
    if (this.available && this.renderer) {
      this._setShadowQuality()
      this.resize()
    }
    return this
  }

  AgentOfficeScene3D.prototype.setZoom = function (z) {
    this.zoom = clampZoom(z)
    this._applyCamera()
    return this
  }

  AgentOfficeScene3D.prototype.start = function () { this._enabled = true; return this._start() }
  AgentOfficeScene3D.prototype.stop = function () { this._enabled = false; return this._stop() }
  AgentOfficeScene3D.prototype.setDim = function () { return this }

  // what the pointer is over: the box around a worker's body, not the tag
  AgentOfficeScene3D.prototype.hit = function (px, py) {
    if (!this.available || !this.camera || !this._v) return ""
    const w = this.width || 1, h = this.height || 1
    let best = "", bd = 44
    for (const rt of this._map.values()) {
      if (!rt.group || rt.leaving) continue
      this._v.set(rt.pos.x, 0.95, rt.pos.z).project(this.camera)
      const x = (this._v.x + 1) * 0.5 * w, y = (1 - this._v.y) * 0.5 * h
      const d = Math.hypot(px - x, py - y)
      if (d < bd) { bd = d; best = rt.key }
    }
    return best
  }

  AgentOfficeScene3D.prototype.anchors = function () {
    const out = []
    if (!this.available || !this.camera || !this.scene || !this._v) return out
    const w = this.width || 1
    const h = this.height || 1
    for (const rt of this._map.values()) {
      if (!rt.group || rt.leaving) continue
      const y = (rt.group.position.y || 0) + 1.66
      this._v.set(rt.pos.x, y, rt.pos.z).project(this.camera)
      const x = (this._v.x + 1) * 0.5 * w
      const sy = (1 - this._v.y) * 0.5 * h
      const visible = this._v.z >= -1 && this._v.z <= 1 &&
        x > -120 && x < w + 120 && sy > -120 && sy < h + 120
      out.push({ key: rt.key, x, y: sy, visible })
    }
    return out
  }

  AgentOfficeScene3D.prototype.dispose = function () {
    if (this.disposed) return this
    this.disposed = true
    this.available = false
    this._stop()
    if (this._ro) { try { this._ro.disconnect() } catch (err) { /* noop */ } this._ro = null }
    for (const [target, type, fn, opts] of this._listeners) {
      try { target.removeEventListener(type, fn, opts) } catch (err) { /* noop */ }
    }
    this._listeners.length = 0
    if (this.canvas && this.canvas.style && this._touchAction !== undefined) this.canvas.style.touchAction = this._touchAction
    if (this._pointers) this._pointers.clear()
    if (this._workerBatches) {
      for (const batch of this._workerBatches.values()) batch.dispose()
      this._workerBatches.clear()
    }
    for (const rt of this._map.values()) {
      this._disposeWorkerGlb(rt)
    }
    if (this.workerGroup) {
      this.workerGroup.clear()
      if (this.scene) this.scene.remove(this.workerGroup)
      this.workerGroup = null
    }
    this._workerMatrix = this._workerInverse = null
    this._map.clear()
    this._taken.clear()
    if (this._glbResolvedMap) {
      for (const gltf of this._glbResolvedMap.values()) {
        if (gltf && gltf.scene) {
          this._disposeObject3D(gltf.scene, this._sharedGeo, this._sharedMat)
        }
      }
      this._glbResolvedMap.clear()
    }
    if (this._glbPromiseCache) this._glbPromiseCache.clear()
    if (this._glbCache) {
      for (const cachedScene of this._glbCache.values()) {
        if (cachedScene) {
          this._disposeObject3D(cachedScene, this._sharedGeo, this._sharedMat)
        }
      }
      this._glbCache.clear()
    }
    for (const g of this._sharedGeo) { try { g.dispose() } catch (err) { /* noop */ } }
    for (const m of this._sharedMat) { try { m.dispose() } catch (err) { /* noop */ } }
    this._sharedGeo.clear()
    this._sharedMat.clear()
    this._matCache.clear()
    this._disposeEnv()
    this._disposeDiy()
    if (this.diyGroup && this.scene) this.scene.remove(this.diyGroup)
    this.diyGroup = null
    if (this.env && this.scene) this.scene.remove(this.env)
    this.env = null
    if (this._ring) { if (this.scene) this.scene.remove(this._ring); this._ring = null }
    this._teardown()
    this.agents = []
    return this
  }

  // ---------------------------------------------------------------------
  // statics and global export
  // ---------------------------------------------------------------------

  AgentOfficeScene3D.prototype.setTime = function (date) { return this.refreshTime(date) }

  AgentOfficeScene3D.VERSION = VERSION
  AgentOfficeScene3D.SCENES = SCENES
  AgentOfficeScene3D.SCENE_IDS = SCENE_IDS
  AgentOfficeScene3D.THEMES = THEMES
  AgentOfficeScene3D.Layout = LAYOUT
  AgentOfficeScene3D.ROOM = ROOM
  AgentOfficeScene3D.DESKS = DESKS
  AgentOfficeScene3D.SOFA = SOFA
  AgentOfficeScene3D.SPOTS = SPOTS
  AgentOfficeScene3D.BLOCKERS = BLOCKERS
  AgentOfficeScene3D.HUBS = HUBS
  AgentOfficeScene3D.STATUS_COLORS = STATUS_COLORS
  AgentOfficeScene3D.QUALITIES = QUALITIES
  AgentOfficeScene3D.MAX_AGENTS = MAX_AGENTS
  AgentOfficeScene3D.KENNEY_CHARACTERS = KENNEY_CHARACTERS
  AgentOfficeScene3D.FURN_BASE = FURN_BASE
  AgentOfficeScene3D.mixColor = mixColor
  AgentOfficeScene3D.colorToHex = colorToHex
  AgentOfficeScene3D.parseColor = parseColor
  AgentOfficeScene3D.lighten = lighten
  AgentOfficeScene3D.darken = darken
  AgentOfficeScene3D.timeOfDay = timeOfDay
  AgentOfficeScene3D.computeLampFactor = computeLampFactor
  AgentOfficeScene3D.projectToScreen = projectToScreen
  AgentOfficeScene3D.clampZoom = clampZoom
  AgentOfficeScene3D.clampPolar = clampPolar
  AgentOfficeScene3D.wrapAzimuth = wrapAzimuth
  AgentOfficeScene3D.hashKey = hashKey
  AgentOfficeScene3D.spotKindForStatus = spotKindForStatus
  AgentOfficeScene3D.seatFor = seatFor
  AgentOfficeScene3D.assignSeats = assignSeats
  AgentOfficeScene3D.routeFor = routeFor
  AgentOfficeScene3D.laneRoute = laneRoute
  AgentOfficeScene3D.connectRoute = connectRoute
  AgentOfficeScene3D.exitRoute = exitRoute
  AgentOfficeScene3D.blockedAt = blockedAt
  AgentOfficeScene3D.routeBlocked = routeBlocked
  AgentOfficeScene3D.sampleRoute = sampleRoute
  AgentOfficeScene3D.faceAngle = faceAngle
  AgentOfficeScene3D.isSupported = function () {
    return !!(THREE && THREE.WebGLRenderer && typeof document !== "undefined")
  }
  AgentOfficeScene3D.themeFor = themeFor

  global.AgentOfficeScene3D = AgentOfficeScene3D
})(typeof globalThis !== "undefined" ? globalThis : this)
