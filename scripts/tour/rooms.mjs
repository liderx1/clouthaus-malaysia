// Cameras inside a home, from the developer's plan (public/map/plate.json): every room is found from its plan point by
// looking for the nearest wall in the four directions of the plan, and the camera stands where a photographer would.
// Plan coordinates: u along the tower's long side, v toward the side it faces, metres from the floor's centre.

/** @typedef {[number, number, number, number]} Wall a wall's two corners on the plan: u0, v0, u1, v1 */
/** @typedef {{ u0: number, u1: number, v0: number, v1: number }} Box */
/** @typedef {{ k: string, at: [number, number] }} Room */
/** @typedef {{ unit: number, poly: [number, number][], rooms: Room[] }} Unit */
/** @typedef {{ p: [number, number, number], t: [number, number, number], fov: number }} Cam */

/** how far a room reaches when nothing stops a look (a doorway): a room is never larger than this */
const REACH = 6;
/** a bathroom reaches no further than this from its plan point */
const BATH = 1.6;
/** the eye of the camera above the floor; what it looks at, a little lower */
const EYE = 1.5;
const AIM = 1.25;

/** where a ray from (u, v) along (du, dv) first meets a box, or Infinity */
function hit(
  /** @type {number} */ u,
  /** @type {number} */ v,
  /** @type {number} */ du,
  /** @type {number} */ dv,
  /** @type {Box} */ b,
) {
  if (du) {
    const x = du > 0 ? b.u0 : b.u1;
    const s = (x - u) / du;
    return s > 0 && v >= b.v0 && v <= b.v1 ? s : Infinity;
  }
  const y = dv > 0 ? b.v0 : b.v1;
  const s = (y - v) / dv;
  return s > 0 && u >= b.u0 && u <= b.u1 ? s : Infinity;
}

/** the walls as boxes, and the unit's outline as thin walls */
export function blockers(/** @type {Wall[]} */ walls, /** @type {[number, number][]} */ poly = []) {
  /** @type {Box[]} */
  const out = walls
    .filter((w) => Math.max(Math.abs(w[2] - w[0]), Math.abs(w[3] - w[1])) >= 0.5)
    .map((w) => ({
      u0: Math.min(w[0], w[2]),
      u1: Math.max(w[0], w[2]),
      v0: Math.min(w[1], w[3]),
      v1: Math.max(w[1], w[3]),
    }));
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i],
      b = poly[(i + 1) % poly.length];
    out.push({
      u0: Math.min(a[0], b[0]) - 0.02,
      u1: Math.max(a[0], b[0]) + 0.02,
      v0: Math.min(a[1], b[1]) - 0.02,
      v1: Math.max(a[1], b[1]) + 0.02,
    });
  }
  return out;
}

/** the room round a plan point: as far as the nearest wall each way (at most REACH) */
export function roomBox(/** @type {[number, number]} */ at, /** @type {Box[]} */ boxes, reach = REACH) {
  const [u, v] = at;
  const far = (/** @type {number} */ du, /** @type {number} */ dv) =>
    Math.min(reach, ...boxes.map((b) => hit(u, v, du, dv, b)));
  return { u0: u - far(-1, 0), u1: u + far(1, 0), v0: v - far(0, -1), v1: v + far(0, 1) };
}

/** which sides of a room are the tower's glass: the room reaches the unit's outer edge there */
export function glassSides(/** @type {Box} */ r, /** @type {[[number, number], [number, number]]} */ bbox, tol = 0.6) {
  const [[u0, v1], [u1, v0]] = bbox; // the plan's corners: top-left (u0, v max) and bottom-right (u1, v min)
  /** @type {('+u' | '-u' | '+v' | '-v')[]} */
  const out = [];
  if (r.v1 >= v1 - tol) out.push('+v');
  if (r.v0 <= v0 + tol) out.push('-v');
  if (r.u0 <= u0 + tol) out.push('-u');
  if (r.u1 >= u1 - tol) out.push('+u');
  return out;
}

const DIR = { '+u': [1, 0], '-u': [-1, 0], '+v': [0, 1], '-v': [0, -1] };

/** the rooms a home is shown by, in order: where one lives, where one cooks, where one sleeps, where one bathes */
export const ROOM_ORDER = /** @type {const} */ ([
  ['living'],
  ['kitchen'],
  ['master', 'bed'],
  ['mbath', 'bath', 'bath1'],
]);

/** does the segment from p to q cross a box (2D slab test)? */
export function crosses(/** @type {number[]} */ p, /** @type {number[]} */ q, /** @type {Box} */ b) {
  let t0 = 0,
    t1 = 1;
  const d = [q[0] - p[0], q[1] - p[1]];
  const lo = [b.u0, b.v0],
    hi = [b.u1, b.v1];
  for (let i = 0; i < 2; i++) {
    if (Math.abs(d[i]) < 1e-9) {
      if (p[i] < lo[i] || p[i] > hi[i]) return false;
      continue;
    }
    let a = (lo[i] - p[i]) / d[i],
      c = (hi[i] - p[i]) / d[i];
    if (a > c) [a, c] = [c, a];
    t0 = Math.max(t0, a);
    t1 = Math.min(t1, c);
    if (t0 > t1) return false;
  }
  return true;
}

/** is a plan point inside a polygon (even-odd) */
export function inside(/** @type {number[]} */ p, /** @type {number[][]} */ poly) {
  let r = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [a, b] = [poly[i], poly[j]];
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) r = !r;
  }
  return r;
}

/** how far a plan point is from the nearest box */
const clearance = (/** @type {number[]} */ p, /** @type {Box[]} */ boxes) =>
  Math.min(
    ...boxes.map((b) => Math.hypot(Math.max(b.u0 - p[0], 0, p[0] - b.u1), Math.max(b.v0 - p[1], 0, p[1] - b.v1))),
  );

/**
 * Where a photographer stands to show a point: a free spot in the area (`within`, else anywhere in the home) from which
 * the point and a stretch either side of it are in plain sight, as far back as the room allows (up to `far` metres),
 * preferring a slight angle to a straight-on look.
 * @param {[number, number]} target what is shown (on the glass: a point just inside it)
 * @param {[number, number][]} poly the home's outline
 * @param {Box[]} boxes walls
 * @param {{ within?: Box, far?: number, normal?: [number, number] }} [o]
 * @returns {[number, number] | null}
 */
export function standpoint(target, poly, boxes, o = {}) {
  const far = o.far ?? 6;
  const us = poly.map((q) => q[0]),
    vs = poly.map((q) => q[1]);
  const area = o.within ?? { u0: Math.min(...us), u1: Math.max(...us), v0: Math.min(...vs), v1: Math.max(...vs) };
  let best = null,
    score = -Infinity;
  for (let u = area.u0 + 0.2; u <= area.u1 - 0.2; u += 0.2)
    for (let v = area.v0 + 0.2; v <= area.v1 - 0.2; v += 0.2) {
      const p = [u, v];
      if (!inside(p, poly) || clearance(p, boxes) < 0.35) continue;
      const d = Math.hypot(target[0] - u, target[1] - v);
      if (d < 1.4) continue;
      // the point and 0.6 m either side of it, across the line of sight
      const n = [-(target[1] - v) / d, (target[0] - u) / d];
      const aims = [0, -0.6, 0.6].map((k) => [target[0] + n[0] * k, target[1] + n[1] * k]);
      if (aims.some((q) => boxes.some((b) => crosses(p, q, b)))) continue;
      let s = Math.min(d, far) - Math.max(0, d - far) * 0.5;
      if (o.normal) {
        const c = Math.abs(((target[0] - u) * o.normal[0] + (target[1] - v) * o.normal[1]) / d);
        s += 0.6 * Math.min(Math.sqrt(Math.max(0, 1 - c * c)), 0.45);
      }
      if (s > score) ((score = s), (best = p));
    }
  return best ? [+best[0].toFixed(2), +best[1].toFixed(2)] : null;
}

/**
 * A home's pictures: one camera per room it is shown by.
 * @param {Unit} unit
 * @param {Wall[]} walls
 * @param {[[number, number], [number, number]]} bbox
 * @param {number} floor
 * @returns {{ room: string, cam: Cam }[]}
 */
export function homeShots(unit, walls, bbox, floor) {
  const boxes = blockers(walls, unit.poly);
  const find = (/** @type {readonly string[]} */ ks) => ks.map((k) => unit.rooms.find((r) => r.k === k)).find(Boolean);
  /** @type {{ room: string, cam: Cam }[]} */
  const out = [];
  for (const ks of ROOM_ORDER) {
    const room = find(ks);
    if (!room) continue;
    const bath = /bath/.test(room.k);
    const box = roomBox(room.at, boxes, bath ? BATH : REACH);
    const glass = bath || room.k === 'kitchen' ? [] : glassSides(box, bbox);
    /** @type {[number, number]} */
    let target = room.at;
    /** @type {[number, number] | undefined} */
    let normal;
    const g = /** @type {keyof typeof DIR | undefined} */ (glass[0]);
    if (g) {
      // the glass at the room's own point, just inside it
      const [gu, gv] = DIR[g];
      target = gu
        ? [(gu > 0 ? box.u1 : box.u0) - gu * 0.25, room.at[1]]
        : [room.at[0], (gv > 0 ? box.v1 : box.v0) - gv * 0.25];
      normal = [gu, gv];
    }
    // living rooms and kitchens are open: seen from anywhere in the home; a bedroom or bathroom from inside it
    const pad = 0.4;
    const within =
      room.k === 'living' || room.k === 'kitchen'
        ? undefined
        : { u0: box.u0 - pad, u1: box.u1 + pad, v0: box.v0 - pad, v1: box.v1 + pad };
    const far = bath ? 2.8 : room.k === 'kitchen' ? 4.5 : room.k === 'living' ? 7 : 5;
    const p =
      standpoint(target, unit.poly, boxes, { within, far, normal }) ?? standpoint(target, unit.poly, boxes, { far });
    if (!p) continue;
    const aimZ = bath ? AIM - 0.2 : AIM;
    out.push({
      room: room.k,
      cam: { p: [p[0], p[1], floor + EYE], t: [target[0], target[1], floor + aimZ], fov: bath ? 80 : 72 },
    });
  }
  return out;
}
