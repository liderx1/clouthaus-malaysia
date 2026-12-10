// The cut-away floor for the "pick your home" picture (capture build only, see capture.js): the typical floor of the
// tower built from the developer's plan (public/map/plate.json) in real metres, the tower above it lifted off, the
// walls at room height, every room furnished with plain shapes by what it is (a bed in a bedroom, a sofa in the
// living room), so the photo model knows what stands where. Each unit is its own named part, so its outline on the
// picture can be drawn from the same camera and lit when it is chosen.
import * as THREE from 'three';

const CUT = 2.2; // walls cut below the 3.0 m ceiling, so the rooms read from above
const CEIL = 3.0; // inside a home: the walls reach the ceiling
const SLAB = 0.35;

/** plain materials: the photo model takes materials and light from the reference, the 3D only says what is what */
const mat = (/** @type {string} */ c, o = {}) =>
  new THREE.MeshStandardMaterial({ color: c, roughness: 0.75, metalness: 0, side: THREE.DoubleSide, ...o });
const M = {
  slab: mat('#8C867C'),
  floor: mat('#CDBBA0', { roughness: 0.55, emissive: '#E8C99A', emissiveIntensity: 0.55 }), // lit homes at dusk
  corridor: mat('#A9A49B', { emissive: '#A9A49B', emissiveIntensity: 0.3 }),
  wall: mat('#ECE8E0', { emissive: '#ECE8E0', emissiveIntensity: 0.25 }),
  glass: mat('#9FB8C8', { transparent: true, opacity: 0.22, roughness: 0.1, metalness: 0.2 }),
  mullion: mat('#3A332B', { metalness: 0.6, roughness: 0.4 }),
  sofa: mat('#5C6B7A', { emissive: '#5C6B7A', emissiveIntensity: 0.4 }),
  bed: mat('#F2EEE6', { emissive: '#F2EEE6', emissiveIntensity: 0.5 }),
  head: mat('#6B5440', { emissive: '#6B5440', emissiveIntensity: 0.4 }),
  wood: mat('#7A5A3E', { emissive: '#7A5A3E', emissiveIntensity: 0.4 }),
  stone: mat('#E4DFD6', { emissive: '#E4DFD6', emissiveIntensity: 0.45 }),
  rug: mat('#B7A58C', { emissive: '#B7A58C', emissiveIntensity: 0.45 }),
  tile: mat('#D9D6D0', { emissive: '#D9D6D0', emissiveIntensity: 0.45 }),
  lamp: new THREE.MeshBasicMaterial({ color: '#FFD9A0' }),
};

/** what stands in a room, on its plan point: [w along u, d along v, h, material, du, dv] */
const FURNITURE = /** @type {Record<string, any[][]>} */ ({
  living: [
    [2.4, 0.95, 0.75, 'sofa', 0, -0.9],
    [1.2, 0.7, 0.4, 'stone', 0, 0.2],
    [2.6, 1.9, 0.02, 'rug', 0, -0.3],
    [1.8, 0.4, 0.55, 'wood', 0, 1.6],
  ],
  dining: [
    [1.6, 0.9, 0.75, 'wood', 0, 0],
    [0.45, 0.45, 0.9, 'sofa', -0.45, 0.75],
    [0.45, 0.45, 0.9, 'sofa', 0.45, 0.75],
    [0.45, 0.45, 0.9, 'sofa', -0.45, -0.75],
    [0.45, 0.45, 0.9, 'sofa', 0.45, -0.75],
  ],
  kitchen: [
    [2.6, 0.6, 0.9, 'stone', 0, 0.6],
    [1.6, 0.9, 0.9, 'stone', 0, -0.6],
  ],
  master: [
    [1.8, 2.0, 0.55, 'bed', 0, 0],
    [1.9, 0.12, 1.1, 'head', 0, 1.05],
    [0.5, 0.45, 0.5, 'wood', -1.25, 0.85],
    [0.5, 0.45, 0.5, 'wood', 1.25, 0.85],
  ],
  bed: [
    [1.5, 2.0, 0.55, 'bed', 0, 0],
    [1.6, 0.12, 1.0, 'head', 0, 1.05],
  ],
  bed2: [
    [1.2, 2.0, 0.5, 'bed', 0, 0],
    [1.3, 0.12, 0.9, 'head', 0, 1.05],
  ],
  bed3: [
    [1.0, 2.0, 0.5, 'bed', 0, 0],
    [1.1, 0.12, 0.9, 'head', 0, 1.05],
  ],
  study: [
    [1.4, 0.65, 0.75, 'wood', 0, 0.3],
    [0.5, 0.5, 0.9, 'sofa', 0, -0.4],
  ],
  mbath: [
    [1.6, 0.55, 0.85, 'stone', 0, 0.5],
    [1.0, 1.0, 0.05, 'tile', 0, -0.5],
  ],
  bath: [
    [1.2, 0.5, 0.85, 'stone', 0, 0.4],
    [0.9, 0.9, 0.05, 'tile', 0, -0.4],
  ],
  bath1: [[1.0, 0.5, 0.85, 'stone', 0, 0.3]],
  bath2: [[1.0, 0.5, 0.85, 'stone', 0, 0.3]],
  utility: [[0.6, 0.6, 0.85, 'stone', 0, 0]],
  foyer: [],
});

/**
 * @param {any} plate public/map/plate.json
 * @param {number} z the floor's height in the tower (m)
 * @param {boolean} [inside] for a picture inside a home: full-height walls and glass, and a ceiling
 * @returns {{ group: THREE.Group, units: Map<number, number[][]>, top: number }} the group in the plan's own frame
 *   (x = u, y = up, z = −v, origin at the floor's centre and slab top), each unit's outline on the plan
 */
export function buildCutaway(plate, z, inside = false) {
  const WALL = inside ? CEIL : CUT;
  const g = new THREE.Group();
  g.name = 'cutaway';
  const [[u0, v0], [u1, v1]] = plate.bbox;
  const W = u1 - u0,
    D = v0 - v1,
    R = 4.6;
  // the slab: the rounded floor plate
  const s = new THREE.Shape();
  const x0 = u0,
    y0 = v1;
  s.moveTo(x0 + R, y0);
  s.lineTo(x0 + W - R, y0);
  s.quadraticCurveTo(x0 + W, y0, x0 + W, y0 + R);
  s.lineTo(x0 + W, y0 + D - R);
  s.quadraticCurveTo(x0 + W, y0 + D, x0 + W - R, y0 + D);
  s.lineTo(x0 + R, y0 + D);
  s.quadraticCurveTo(x0, y0 + D, x0, y0 + D - R);
  s.lineTo(x0, y0 + R);
  s.quadraticCurveTo(x0, y0, x0 + R, y0);
  const slab = new THREE.Mesh(new THREE.ExtrudeGeometry(s, { depth: SLAB, bevelEnabled: false }), M.slab);
  slab.rotation.x = -Math.PI / 2; // shape x = u, shape y = v → world z = −v
  slab.position.y = -SLAB;
  g.add(slab);
  const corridor = new THREE.Mesh(new THREE.ShapeGeometry(s), M.corridor);
  corridor.rotation.x = -Math.PI / 2;
  corridor.position.y = 0.005;
  g.add(corridor);
  // the homes' floors, one named part per unit
  /** @type {Map<number, number[][]>} */
  const units = new Map();
  for (const u of plate.units) {
    if (u.upper) continue; // only on the higher floors
    const sh = new THREE.Shape(u.poly.map((/** @type {number[]} */ p) => new THREE.Vector2(p[0], p[1])));
    const m = new THREE.Mesh(new THREE.ShapeGeometry(sh), M.floor);
    m.rotation.x = -Math.PI / 2;
    m.position.y = 0.02;
    m.name = `unit-${u.unit}`;
    g.add(m);
    units.set(u.unit, u.poly);
    // furniture by room
    for (const r of u.rooms) {
      for (const [w, d, h, k, du, dv] of FURNITURE[r.k] ?? []) {
        const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), /** @type {any} */ (M)[k]);
        b.position.set(r.at[0] + du, 0.02 + h / 2, -(r.at[1] + dv));
        b.castShadow = b.receiveShadow = true;
        g.add(b);
      }
      // a warm ceiling light over each room, seen from above as a glow on the floor
      const l = new THREE.Mesh(new THREE.CircleGeometry(0.35, 16), M.lamp);
      l.rotation.x = -Math.PI / 2;
      l.position.set(r.at[0], 0.03, -r.at[1]);
      g.add(l);
    }
  }
  // the walls straight from the plan: one instanced box, scaled per wall
  const box = new THREE.BoxGeometry(1, 1, 1);
  const walls = new THREE.InstancedMesh(box, M.wall, plate.walls.length);
  const o = new THREE.Object3D();
  // the plan's linework also has door swings and ticks: only strokes at least 0.5 m long stand up as walls
  const real = plate.walls.filter((/** @type {number[]} */ w) => Math.max(Math.abs(w[2] - w[0]), Math.abs(w[3] - w[1])) >= 0.5);
  walls.count = real.length;
  real.forEach((/** @type {number[]} */ w, /** @type {number} */ i) => {
    const [a, b, c, d] = w;
    o.position.set((a + c) / 2, WALL / 2, -(b + d) / 2);
    o.scale.set(Math.max(0.1, Math.abs(c - a)), WALL, Math.max(0.1, Math.abs(d - b)));
    o.updateMatrix();
    walls.setMatrixAt(i, o.matrix);
  });
  walls.castShadow = walls.receiveShadow = true;
  g.add(walls);
  // the curtain wall cut low (a glass balustrade height), with its mullions
  const ring = s.getSpacedPoints(160);
  const GH = inside ? CEIL : 1.1;
  const mull = new THREE.InstancedMesh(new THREE.BoxGeometry(0.08, GH, 0.12), M.mullion, ring.length);
  ring.forEach((p, i) => {
    o.position.set(p.x, GH / 2, -p.y);
    o.scale.set(1, 1, 1);
    o.updateMatrix();
    mull.setMatrixAt(i, o.matrix);
  });
  g.add(mull);
  const glassPath = new THREE.Shape(ring);
  // only its sides: the caps (group 0) would lid the floor
  const glass = new THREE.Mesh(
    new THREE.ExtrudeGeometry(glassPath, { depth: GH, bevelEnabled: false, curveSegments: 1 }),
    [new THREE.MeshBasicMaterial({ visible: false }), M.glass],
  );
  glass.rotation.x = -Math.PI / 2;
  g.add(glass);
  if (inside) {
    const c = new THREE.Mesh(new THREE.ShapeGeometry(s), mat('#F4F1EB', { emissive: '#F4F1EB', emissiveIntensity: 0.35 }));
    c.rotation.x = Math.PI / 2; // facing down
    c.position.y = CEIL;
    g.add(c);
  }
  g.position.y = z;
  return { group: g, units, top: z };
}
