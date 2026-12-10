// The photoreal tour's pure logic (src/tour): which picture format fits the screen, how to get from one scene to another
// through the clips that exist, the order of the automatic tour, and where a spot's outline and label sit on the
// picture, and how a drag runs through a turn's frames. Scenes and clips come from site.config.json (`tour`); outlines
// from src/tour/spots.json.

/** @typedef {{ from: string, to: string }} Clip */
/** @typedef {[number, number][]} Poly  corners as fractions of the picture, x to the right, y down */

/**
 * The picture format for a screen: 'wide' (16:9) for landscape, 'tall' (9:16) for portrait.
 * @param {number} w @param {number} h
 * @returns {'wide' | 'tall'}
 */
export const formatFor = (w, h) => (w >= h ? 'wide' : 'tall');

/**
 * Every scene a clip leads to from each scene. A clip plays both ways (the reverse is its own file).
 * @param {Clip[]} clips
 * @returns {Map<string, string[]>}
 */
export function links(clips) {
  /** @type {Map<string, string[]>} */
  const m = new Map();
  const add = (/** @type {string} */ a, /** @type {string} */ b) => {
    const l = m.get(a) ?? [];
    if (!l.includes(b)) l.push(b);
    m.set(a, l);
  };
  for (const c of clips) {
    add(c.from, c.to);
    add(c.to, c.from);
  }
  return m;
}

/**
 * The scenes passed through on the way from one scene to another, both ends included (fewest clips), or null when
 * no chain of clips joins them.
 * @param {Clip[]} clips @param {string} from @param {string} to
 * @returns {string[] | null}
 */
export function route(clips, from, to) {
  if (from === to) return [from];
  const next = links(clips);
  /** @type {Map<string, string>} */
  const prev = new Map([[from, '']]);
  const queue = [from];
  while (queue.length) {
    const a = /** @type {string} */ (queue.shift());
    for (const b of next.get(a) ?? []) {
      if (prev.has(b)) continue;
      prev.set(b, a);
      if (b === to) {
        const path = [to];
        for (let s = a; s; s = /** @type {string} */ (prev.get(s))) path.unshift(s);
        return path;
      }
      queue.push(b);
    }
  }
  return null;
}

/**
 * The automatic tour (for a screen recording): every scene once, in the order the clips are listed, going back
 * through a scene to reach its next branch. It stops at the last new scene instead of flying back to the start.
 * @param {Clip[]} clips @param {string} start
 * @returns {string[]}
 */
export function reel(clips, start) {
  const next = links(clips);
  const seen = new Set([start]);
  /** @type {{ scene: string, back: boolean }[]} */
  const out = [{ scene: start, back: false }];
  const walk = (/** @type {string} */ a) => {
    for (const b of next.get(a) ?? []) {
      if (seen.has(b)) continue;
      seen.add(b);
      out.push({ scene: b, back: false });
      walk(b);
      out.push({ scene: a, back: true });
    }
  };
  walk(start);
  // no flying back once the last scene has been seen
  while (out.length > 1 && out[out.length - 1].back) out.pop();
  return out.map((o) => o.scene);
}

/**
 * The file name of the clip from one scene to another in a format, without the folder or extension.
 * @param {string} from @param {string} to @param {'wide' | 'tall'} fmt
 */
export const clipName = (from, to, fmt) => `${from}-${to}-${fmt}`;

/**
 * An outline as the `points` of an SVG polygon in a w × h box.
 * @param {Poly} poly @param {number} w @param {number} h
 */
export const points = (poly, w, h) =>
  poly.map(([x, y]) => `${Math.round(x * w * 10) / 10},${Math.round(y * h * 10) / 10}`).join(' ');

/**
 * Where a spot's label sits, as fractions of the picture: beside the outline on the chosen side, at a height
 * `at` of the way down it (0 the top, 1 the bottom).
 * @param {Poly} poly @param {'left' | 'right'} [side] @param {number} [at]
 * @returns {[number, number]}
 */
export function anchor(poly, side = 'right', at = 0.5) {
  const xs = poly.map((p) => p[0]),
    ys = poly.map((p) => p[1]);
  const top = Math.min(...ys),
    bottom = Math.max(...ys);
  return [side === 'left' ? Math.min(...xs) : Math.max(...xs), top + (bottom - top) * at];
}

/**
 * What a `#view` address asks for: null when it is not about the photo views; else the scene to show (if one is
 * named) and whether the views play by themselves (`#view=auto`, for a screen recording).
 * @param {string} hash
 * @returns {{ scene: string | null, auto: boolean } | null}
 */
export function readView(hash) {
  const h = decodeURIComponent(hash.replace(/^#/, ''));
  const [k, v = ''] = h.split('=');
  if (k !== 'view') return null;
  return { scene: v && v !== 'auto' ? v : null, auto: v === 'auto' };
}

/**
 * The camera's vertical field of view (degrees) that matches a photograph shown like object-fit: cover. A screen
 * wider than the picture crops its top and bottom, so the camera sees less height; a narrower one crops the sides
 * and the height stays.
 * @param {number} fov the photograph's vertical field of view @param {number} pic its width / height
 * @param {number} screen the screen's width / height
 */
export function coverFov(fov, pic, screen) {
  if (screen <= pic) return fov;
  const r = Math.PI / 180;
  return (2 * Math.atan((Math.tan((fov * r) / 2) * pic) / screen)) / r;
}

/** a turn is cut into this many frames, laid out on sheets of `PER` frames, `COLS` across */
export const TURN = { frames: 48, per: 12, cols: 4 };

/**
 * Where a turn's frame sits: which sheet, and its column and row on it.
 * @param {number} i frame, 0 = the photograph
 * @returns {{ sheet: number, col: number, row: number }}
 */
export function cell(i) {
  const k = i % TURN.per;
  return { sheet: Math.floor(i / TURN.per), col: k % TURN.cols, row: Math.floor(k / TURN.cols) };
}

/**
 * The frame a drag lands on: a drag across the whole picture runs the whole turn, the way it turns (`dir`, +1 or
 * −1) being the way the hand moves; it stops at both ends.
 * @param {number} from frame when the drag began @param {number} dx pixels moved @param {number} width of the picture
 * @param {number} [dir]
 * @returns {number}
 */
export function scrub(from, dx, width, dir = 1) {
  const f = from + (dir * dx * (TURN.frames - 1)) / Math.max(1, width);
  return Math.max(0, Math.min(TURN.frames - 1, Math.round(f)));
}

/**
 * The middle of an outline (its corners' average): where a home's letter sits, and where the push into it aims.
 * @param {Poly} poly
 * @returns {[number, number]}
 */
export const centre = (poly) => [
  poly.reduce((a, q) => a + q[0], 0) / poly.length,
  poly.reduce((a, q) => a + q[1], 0) / poly.length,
];
