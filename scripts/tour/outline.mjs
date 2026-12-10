// The outline of the visible part of a building slice, from a mask the 3D map draws (src/capture → __cap.mask): the
// biggest patch of lit pixels, traced around its edge and thinned to a few corners. The film tour draws it on the
// photograph (src/tour/spots.json), so a part hidden behind a nearer tower is not outlined.

/**
 * The edge of the biggest patch of `1` pixels, as pixel corners in order around it (clockwise on screen), or [] when
 * there is none.
 * @param {Uint8Array} m  one byte per pixel, row by row from the top
 * @param {number} w @param {number} h
 * @returns {[number, number][]}
 */
export function trace(m, w, h) {
  // the biggest patch (4-connected)
  const id = new Int32Array(w * h);
  let best = 0,
    bestN = 0,
    label = 0;
  for (let i = 0; i < w * h; i++) {
    if (!m[i] || id[i]) continue;
    label++;
    let n = 0;
    const stack = [i];
    id[i] = label;
    while (stack.length) {
      const j = /** @type {number} */ (stack.pop());
      n++;
      const x = j % w,
        y = (j - x) / w;
      for (const k of [x > 0 ? j - 1 : -1, x < w - 1 ? j + 1 : -1, y > 0 ? j - w : -1, y < h - 1 ? j + w : -1])
        if (k >= 0 && m[k] && !id[k]) ((id[k] = label), stack.push(k));
    }
    if (n > bestN) ((bestN = n), (best = label));
  }
  if (!best) return [];
  const on = (/** @type {number} */ x, /** @type {number} */ y) =>
    x >= 0 && y >= 0 && x < w && y < h && id[y * w + x] === best;
  // Moore-neighbour tracing from the patch's first pixel (top row, leftmost)
  const D = [
    [1, 0],
    [1, 1],
    [0, 1],
    [-1, 1],
    [-1, 0],
    [-1, -1],
    [0, -1],
    [1, -1],
  ];
  let s = 0;
  while (id[s] !== best) s++;
  const sx = s % w,
    sy = (s - sx) / w;
  /** @type {[number, number][]} */
  const pts = [[sx, sy]];
  let cx = sx,
    cy = sy,
    back = 4; // the pixel to the west of the first one is outside the patch
  for (let guard = 0; guard < 4 * w * h; guard++) {
    let moved = false;
    for (let k = 1; k <= 8; k++) {
      const d = (back + k) % 8;
      const nx = cx + D[d][0],
        ny = cy + D[d][1];
      if (!on(nx, ny)) continue;
      const p = (back + k - 1) % 8; // the last outside pixel looked at becomes the next starting point
      const bx = cx + D[p][0] - nx,
        by = cy + D[p][1] - ny;
      back = D.findIndex(([dx, dy]) => dx === bx && dy === by);
      cx = nx;
      cy = ny;
      moved = true;
      break;
    }
    if (!moved || (cx === sx && cy === sy)) break;
    pts.push([cx, cy]);
  }
  return pts;
}

/**
 * Fewer corners: Douglas–Peucker on a closed outline, keeping every corner more than `tol` from the line it is cut to.
 * @param {[number, number][]} pts @param {number} tol
 * @returns {[number, number][]}
 */
export function simplify(pts, tol) {
  if (pts.length < 4) return pts;
  const dp = (/** @type {[number, number][]} */ p) => {
    /** @type {[number, number][]} */
    const out = [p[0]];
    const rec = (/** @type {number} */ a, /** @type {number} */ b) => {
      const [ax, ay] = p[a],
        [bx, by] = p[b];
      const len = Math.hypot(bx - ax, by - ay) || 1;
      let far = -1,
        fd = tol;
      for (let i = a + 1; i < b; i++) {
        const d = Math.abs((bx - ax) * (ay - p[i][1]) - (ax - p[i][0]) * (by - ay)) / len;
        if (d > fd) ((fd = d), (far = i));
      }
      if (far < 0) return out.push(p[b]);
      rec(a, far);
      rec(far, b);
    };
    rec(0, p.length - 1);
    return out;
  };
  // cut the loop at the corner farthest from the first, and thin each half
  let far = 0,
    fd = -1;
  for (let i = 1; i < pts.length; i++) {
    const d = Math.hypot(pts[i][0] - pts[0][0], pts[i][1] - pts[0][1]);
    if (d > fd) ((fd = d), (far = i));
  }
  const a = dp(pts.slice(0, far + 1)),
    b = dp([...pts.slice(far), pts[0]]);
  return [...a, ...b.slice(1, -1)];
}

/**
 * The outline of a mask as fractions of the picture (the film tour's spots), or null for an empty mask.
 * @param {Uint8Array} m @param {number} w @param {number} h @param {number} [tol] pixels
 * @returns {[number, number][] | null}
 */
export function outline(m, w, h, tol = 1.5) {
  const p = trace(m, w, h);
  if (p.length < 3) return null;
  // pixel centres → picture fractions
  return simplify(p, tol).map(([x, y]) => [+((x + 0.5) / w).toFixed(4), +((y + 0.5) / h).toFixed(4)]);
}
