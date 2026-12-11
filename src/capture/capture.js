// Capture hooks for the cinematic tour's source frames (scripts/tour/capture.mjs drives them from a headless browser).
// NOT part of the site: `node scripts/build-map.mjs --capture` bundles the map with this file into .capture/map.js,
// and the capture script serves that in place of /map/map.js. The shipped bundle never contains it.
//
// The frames this makes are the "image 1" of every photoreal still: the clean 3D view from a fixed camera, in real
// metres, with every part where it stands. The photo model changes materials and light only, so what is painted on
// the photo afterwards (the floor bands that can be chosen) can come straight from the same 3D camera.
import * as THREE from 'three';
import { CONFIG } from '../map/config.js';
import { MALL_H, V } from '../map/data.js';
import { BASE_RIBBON, MR, TOUR_HIDE, edges, mallC, mallGroup } from '../map/mall.js';
import { pinGroup } from '../map/pin.js';
import { TUNNEL_TRACES } from '../map/rail.js';
import { composer } from '../map/post.js';
import { camera, controls, redrawShadows, renderer, scene } from '../map/stage.js';
import { MODE, S } from '../map/state.js';

import { buildCutaway } from './cutaway.js';

const FP = CONFIG.main.footprint ?? { facing: 0 };
const b = ((FP.facing ?? 0) * Math.PI) / 180;
// floor plan → world, as the floor plate does it: u along the long side, v toward the facade the building "faces"
const Uv = [Math.cos(b), -Math.sin(b)],
  Vv = [Math.sin(b), Math.cos(b)];
/** a point given on the building's own plan (u, v in metres from its centre) at height z → east, north, up */
const local = (/** @type {number[]} */ p) => [
  mallC[0] + p[0] * Uv[0] + p[1] * Vv[0],
  mallC[1] + p[0] * Uv[1] + p[1] * Vv[1],
  p[2] ?? 0,
];
/** `{ at: [east, north, up] }` or `{ on: [u, v, up] }` (the building's plan) → world */
const world = (/** @type {any} */ q) => (Array.isArray(q) ? q : q.on ? local(q.on) : q.at);
const vec = (/** @type {any} */ q) => {
  const w = world(q);
  return V(w[0], w[1], w[2]);
};

// free camera: the visitor's limits (stay above the roofs, do not go inside) do not apply to a film camera
controls.maxPolarAngle = Math.PI;
controls.minDistance = 0.01;
controls.maxDistance = 1e5;
controls.enableDamping = false;
controls.autoRotate = false;

/** the pose the film camera must have when a frame is drawn */
let want = /** @type {{ p: THREE.Vector3, t: THREE.Vector3 } | null} */ (null);
// the visitor's camera keeps the point it looks at between the ground and the top of the main building (stage.js →
// keepInBounds), which moves a camera that looks up at the sky from a roof: the film camera is put back just before each
// frame is drawn
const draw = composer.render.bind(composer);
composer.render = (/** @type {number | undefined} */ dt) => {
  if (want) {
    controls.target.copy(want.t);
    camera.position.copy(want.p);
    camera.lookAt(want.t);
    camera.updateMatrixWorld();
  }
  draw(dt);
};

/** everything that is interface rather than scene: rings, glow, outline, pin */
const CHROME = [...TOUR_HIDE, ...BASE_RIBBON, edges, pinGroup, ...TUNNEL_TRACES];
/** capture-only blockouts (a scene's `set`), by scene id */
const SETS = new Map();
let shown = /** @type {THREE.Object3D | null} */ (null);

/** a scene's `set`: plain boxes on the building's plan, enough for the photo model to know what stands where */
function buildSet(/** @type {any[]} */ parts) {
  const g = new THREE.Group();
  for (const p of parts) {
    const [u, v, z] = p.at,
      [su, sv, sz] = p.size;
    const m = new THREE.Mesh(
      new THREE.BoxGeometry(su, sz, sv),
      new THREE.MeshStandardMaterial({
        color: p.color ?? '#B9B2A6',
        roughness: p.rough ?? 0.7,
        metalness: p.metal ?? 0,
        transparent: p.opacity != null,
        opacity: p.opacity ?? 1,
        // lit from within a little, so a blockout reads at night too (the photo model needs to see what stands where)
        emissive: p.glow ?? p.color ?? '#B9B2A6',
        emissiveIntensity: p.glowK ?? 0.35,
        side: THREE.DoubleSide,
      }),
    );
    // local frame of the plan: x = u, y = up, z = −v (the box is centred on `at`, `z` being its underside)
    m.position.set(u, z + sz / 2, -v);
    m.castShadow = m.receiveShadow = true;
    g.add(m);
  }
  g.matrixAutoUpdate = false;
  g.matrix.makeBasis(
    new THREE.Vector3(Uv[0], 0, -Uv[1]),
    new THREE.Vector3(0, 1, 0),
    new THREE.Vector3(-Vv[0], 0, Vv[1]),
  );
  g.matrix.setPosition(mallC[0], 0, -mallC[1]);
  g.visible = false;
  scene.add(g);
  return g;
}

const frames = (/** @type {number} */ n) =>
  new Promise((done) => {
    const from = S.frames;
    const t = setInterval(() => S.frames >= from + n && (clearInterval(t), done(S.frames)), 30);
  });

/** convex hull of 2D points (Andrew's monotone chain) */
function hull(/** @type {number[][]} */ pts) {
  const p = [...pts].sort((a, c) => a[0] - c[0] || a[1] - c[1]);
  const cross = (/** @type {number[]} */ o, /** @type {number[]} */ a, /** @type {number[]} */ c) =>
    (a[0] - o[0]) * (c[1] - o[1]) - (a[1] - o[1]) * (c[0] - o[0]);
  /** @type {number[][]} */
  const lo = [],
    up = [];
  for (const q of p) {
    while (lo.length > 1 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop();
    lo.push(q);
  }
  for (const q of p.reverse()) {
    while (up.length > 1 && cross(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop();
    up.push(q);
  }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}

// masks: everything black, then the main building's slice white where nothing nearer hides it
const BLACK = new THREE.MeshBasicMaterial({ color: 0x000000, fog: false });
const WHITE = new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false, depthFunc: THREE.LessEqualDepth });

/** the cut-away floor (one, built the first time a shot asks for it) and the tower clipped above it */
let cut = /** @type {{ group: THREE.Group, units: Map<number, number[][]>, top: number, inside?: boolean } | null} */ (null);
const lift = new THREE.Plane(new THREE.Vector3(0, -1, 0), 0);
async function cutaway(/** @type {number | null | undefined} */ level, inside = false) {
  if (level == null) {
    if (cut) cut.group.visible = false;
    renderer.localClippingEnabled = false;
    return;
  }
  const z = level * (CONFIG.main.tower?.floorHeight ?? 3.8);
  if (!cut || cut.top !== z || !!cut.inside !== inside) {
    if (cut) scene.remove(cut.group);
    const plate = await (await fetch(String(CONFIG.plate?.data ?? '/map/plate.json'))).json();
    cut = { ...buildCutaway(plate, z, inside), inside };
    const g = cut.group;
    g.matrixAutoUpdate = false;
    g.matrix.makeBasis(
      new THREE.Vector3(Uv[0], 0, -Uv[1]),
      new THREE.Vector3(0, 1, 0),
      new THREE.Vector3(-Vv[0], 0, Vv[1]),
    );
    g.matrix.setPosition(mallC[0], z, -mallC[1]);
    scene.add(g);
  }
  cut.group.visible = true;
  // inside a home the tower's own shell is hidden (the scene's hideMain), not cut
  if (inside) return void (renderer.localClippingEnabled = false);
  // the tower above the floor is lifted off: every material of the main building is clipped at the floor
  lift.constant = z - 0.02;
  renderer.localClippingEnabled = true;
  mallGroup.traverse((o) => {
    const m = /** @type {any} */ (o).material;
    for (const x of Array.isArray(m) ? m : m ? [m] : []) {
      x.clippingPlanes = [lift];
      x.needsUpdate = true;
    }
  });
}

const cap = {
  /** the main building, for planning shots: centre, outline, height, plan axes */
  building: { c: mallC, ring: MR, h: MALL_H, u: Uv, v: Vv },
  local,
  /**
   * Place the film camera. `p` and `t` are `[east, north, up]`, or `{ on: [u, v, up] }` on the building's plan.
   * @param {{ p: any, t: any, fov?: number, near?: number, night?: number, set?: any[], id?: string, hideMain?: boolean, cutaway?: number, inside?: boolean }} s
   */
  async shot(s) {
    S.fly = null;
    S.zoomTo = null;
    S.nightTarget = s.night ?? 1;
    document.body.classList.toggle('is-night', S.nightTarget > 0.5);
    CHROME.forEach((o) => (o.visible = false));
    // a route drawn on the streets is the map's interface, not the city
    MODE.meshes.forEach((m) => (m.g.visible = false));
    if (shown) shown.visible = false;
    shown = null;
    if (s.set?.length) {
      const k = s.id ?? JSON.stringify(s.set);
      if (!SETS.has(k)) SETS.set(k, buildSet(s.set));
      shown = SETS.get(k);
      /** @type {THREE.Object3D} */ (shown).visible = true;
    }
    await cutaway(s.cutaway, !!s.inside);
    redrawShadows();
    // inside the building (a roof deck, a lounge) the tower's own shell is replaced by the scene's blockout
    mallGroup.visible = !s.hideMain;
    camera.fov = s.fov ?? 42;
    camera.near = s.near ?? 4;
    camera.updateProjectionMatrix();
    want = { p: vec(s.p), t: vec(s.t) };
    camera.position.copy(want.p);
    controls.target.copy(want.t);
    return frames(3);
  },
  /** the same, without waiting for the engine to settle: one step of a camera move */
  move(/** @type {any} */ s, n = 1) {
    camera.fov = s.fov ?? camera.fov;
    camera.updateProjectionMatrix();
    want = { p: vec(s.p), t: vec(s.t) };
    camera.position.copy(want.p);
    controls.target.copy(want.t);
    return frames(n);
  },
  /** world points → `[x, y]` on the picture, 0–1 from its top-left corner (`null` behind the camera) */
  project(/** @type {any[]} */ pts) {
    if (want) (camera.position.copy(want.p), camera.lookAt(want.t));
    camera.updateMatrixWorld();
    return pts.map((q) => {
      const n = vec(q).project(camera);
      return n.z > 1 || n.z < -1 ? null : [+((n.x + 1) / 2).toFixed(4), +((1 - n.y) / 2).toFixed(4)];
    });
  },
  /** the outline on the picture of a slice of the main building between two heights (a floor band that can be chosen) */
  band(/** @type {number} */ z0, /** @type {number} */ z1) {
    if (want) (camera.position.copy(want.p), camera.lookAt(want.t));
    camera.updateMatrixWorld();
    /** @type {number[][]} */
    const pts = [];
    for (const z of [z0, z1])
      for (const q of MR) {
        const n = V(q[0], q[1], z).project(camera);
        if (n.z <= 1 && n.z >= -1) pts.push([(n.x + 1) / 2, (1 - n.y) / 2]);
      }
    return hull(pts).map((q) => [+q[0].toFixed(4), +q[1].toFixed(4)]);
  },
  /**
   * The visible part of the main building between two heights, as a w × h mask (a string of '0' / '1', row by row
   * from the top): what a nearer tower hides is left out, so the outline on the photo stays on what can be seen.
   */
  mask(/** @type {number} */ z0, /** @type {number} */ z1, w = 960, h = 540) {
    if (want) (camera.position.copy(want.p), camera.lookAt(want.t));
    camera.updateMatrixWorld();
    const rt = new THREE.WebGLRenderTarget(w, h);
    const keep = {
      bg: scene.background,
      fog: scene.fog,
      over: scene.overrideMaterial,
      clip: renderer.clippingPlanes,
      auto: renderer.autoClear,
      color: renderer.getClearColor(new THREE.Color()),
      alpha: renderer.getClearAlpha(),
      shadows: renderer.shadowMap.autoUpdate,
    };
    scene.background = null;
    scene.fog = null;
    renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(rt);
    renderer.setClearColor(0x000000, 1);
    renderer.clear();
    scene.overrideMaterial = BLACK;
    renderer.render(scene, camera);
    // the same pass again with only the main building, cut to the heights: it passes the depth test where it is in front
    /** @type {THREE.Object3D[]} */
    const path = [];
    for (let o = /** @type {THREE.Object3D | null} */ (mallGroup); o && o !== scene; o = o.parent) path.push(o);
    const vis = scene.children.map((c) => c.visible);
    scene.children.forEach((c) => (c.visible = c.visible && path.includes(c)));
    scene.overrideMaterial = WHITE;
    renderer.clippingPlanes = [
      new THREE.Plane(new THREE.Vector3(0, 1, 0), -z0),
      new THREE.Plane(new THREE.Vector3(0, -1, 0), z1),
    ];
    renderer.autoClear = false;
    renderer.render(scene, camera);
    const px = new Uint8Array(w * h * 4);
    renderer.readRenderTargetPixels(rt, 0, 0, w, h, px);
    scene.children.forEach((c, i) => (c.visible = vis[i]));
    scene.background = keep.bg;
    scene.fog = keep.fog;
    scene.overrideMaterial = keep.over;
    renderer.clippingPlanes = keep.clip;
    renderer.autoClear = keep.auto;
    renderer.setClearColor(keep.color, keep.alpha);
    renderer.shadowMap.autoUpdate = keep.shadows;
    renderer.setRenderTarget(null);
    rt.dispose();
    // the target's rows run from the bottom
    let out = '';
    for (let y = h - 1; y >= 0; y--) {
      let row = '';
      for (let x = 0; x < w; x++) row += px[(y * w + x) * 4] > 127 ? '1' : '0';
      out += row;
    }
    return out;
  },
  /** each unit of the cut-away floor as its outline on the picture, 0–1 from the top-left, by unit number */
  units() {
    if (!cut) return {};
    if (want) (camera.position.copy(want.p), camera.lookAt(want.t));
    camera.updateMatrixWorld();
    /** @type {Record<number, number[][]>} */
    const out = {};
    const top = cut.top;
    for (const [n, poly] of cut.units) {
      out[n] = poly.map((p) => {
        const w = local([p[0], p[1], top + 0.05]);
        const q = V(w[0], w[1], w[2]).project(camera);
        return [+((q.x + 1) / 2).toFixed(4), +((1 - q.y) / 2).toFixed(4)];
      });
    }
    return out;
  },
  frames,
  scene,
};
/** @type {any} */ (window).__cap = cap;
