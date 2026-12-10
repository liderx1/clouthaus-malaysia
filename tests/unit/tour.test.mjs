// The photoreal tour's logic (src/map/core/tour.js) and its data in site.config.json / src/tour/spots.json.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  TURN,
  anchor,
  cell,
  centre,
  clipName,
  coverFov,
  formatFor,
  links,
  points,
  readView,
  reel,
  route,
  scrub,
} from '../../src/map/core/tour.js';

const CLIPS = [
  { from: 'skyline', to: 'tower' },
  { from: 'tower', to: 'lounge' },
  { from: 'tower', to: 'pool' },
];

test('landscape screens get the wide pictures, portrait screens the tall ones', () => {
  assert.equal(formatFor(1920, 1080), 'wide');
  assert.equal(formatFor(390, 844), 'tall');
  assert.equal(formatFor(800, 800), 'wide');
});

test('a clip plays both ways', () => {
  const l = links(CLIPS);
  assert.deepEqual(l.get('tower'), ['skyline', 'lounge', 'pool']);
  assert.deepEqual(l.get('pool'), ['tower']);
});

test('going between scenes passes through the fewest clips', () => {
  assert.deepEqual(route(CLIPS, 'skyline', 'tower'), ['skyline', 'tower']);
  assert.deepEqual(route(CLIPS, 'pool', 'skyline'), ['pool', 'tower', 'skyline']);
  assert.deepEqual(route(CLIPS, 'lounge', 'pool'), ['lounge', 'tower', 'pool']);
  assert.deepEqual(route(CLIPS, 'pool', 'pool'), ['pool']);
  assert.equal(route(CLIPS, 'pool', 'nowhere'), null);
});

test('the automatic tour sees every scene and stops at the last one', () => {
  assert.deepEqual(reel(CLIPS, 'skyline'), ['skyline', 'tower', 'lounge', 'tower', 'pool']);
  assert.deepEqual(reel([], 'skyline'), ['skyline']);
  // every step of the automatic tour is a clip that exists
  const r = reel(CLIPS, 'skyline');
  for (let i = 1; i < r.length; i++)
    assert.ok(
      links(CLIPS)
        .get(r[i - 1])
        ?.includes(r[i]),
    );
});

test('clip names, outlines and label positions', () => {
  assert.equal(clipName('tower', 'pool', 'tall'), 'tower-pool-tall');
  assert.equal(
    points(
      [
        [0.5, 0.25],
        [1, 1],
      ],
      1920,
      1080,
    ),
    '960,270 1920,1080',
  );
  const box = /** @type {[number, number][]} */ ([
    [0.4, 0.2],
    [0.6, 0.2],
    [0.6, 0.8],
    [0.4, 0.8],
  ]);
  assert.deepEqual(anchor(box), [0.6, 0.5]);
  const [x, y] = anchor(box, 'left', 0.25);
  assert.equal(x, 0.4);
  assert.ok(Math.abs(y - 0.35) < 1e-9);
});

test('#view addresses', () => {
  assert.deepEqual(readView('#view'), { scene: null, auto: false });
  assert.deepEqual(readView('#view=auto'), { scene: null, auto: true });
  assert.deepEqual(readView('#view=pool'), { scene: 'pool', auto: false });
  assert.equal(readView('#store=sky-pool-63a'), null);
  assert.equal(readView(''), null);
});

test('the camera matches a photograph shown edge to edge', () => {
  // the same shape as the picture, or narrower: the height is all there
  assert.equal(coverFov(34, 16 / 9, 16 / 9), 34);
  assert.equal(coverFov(52, 9 / 16, 9 / 20), 52);
  // wider: top and bottom are cropped, so the camera sees less height, and the half-angles keep their ratio
  const f = coverFov(34, 16 / 9, 21 / 9);
  assert.ok(f < 34 && f > 25);
  const r = Math.PI / 360;
  assert.ok(Math.abs(Math.tan(f * r) * (21 / 9) - Math.tan(34 * r) * (16 / 9)) < 1e-9);
});

const TOUR = JSON.parse(fs.readFileSync('site.config.json', 'utf8')).tour;
test('the tour in site.config.json hangs together', { skip: !TOUR }, () => {
  const ids = TOUR.scenes.map((/** @type {{id: string}} */ s) => s.id);
  assert.ok(ids.includes(TOUR.start), 'start is a scene');
  assert.equal(new Set(ids).size, ids.length, 'scene ids are unique');
  for (const c of TOUR.clips) assert.ok(ids.includes(c.from) && ids.includes(c.to), `clip ${c.from} → ${c.to}`);
  for (const s of TOUR.scenes) {
    assert.ok(route(TOUR.clips, TOUR.start, s.id), `${s.id} can be reached from the start`);
    for (const p of s.spots ?? []) {
      assert.ok(p.to || p.store, `${s.id}/${p.id} leads somewhere`);
      if (p.to) assert.ok(route(TOUR.clips, s.id, p.to)?.length === 2, `${s.id}/${p.id}: a clip goes to ${p.to}`);
    }
  }
  // every home on the cut-away floor is a home of the developer's plan, and the view inside it is that home's
  const PLATE = JSON.parse(fs.readFileSync('public/map/plate.json', 'utf8'));
  const units = new Set(PLATE.units.map((/** @type {{unit: number}} */ u) => u.unit));
  for (const s of TOUR.scenes) {
    if (s.unit != null) assert.ok(units.has(s.unit), `${s.id}: unit ${s.unit} is on the plan`);
    for (const p of s.spots ?? []) {
      if (p.unit == null) assert.ok(p.label, `${s.id}/${p.id} has a label`);
      else {
        assert.ok(units.has(p.unit), `${s.id}/${p.id}: unit ${p.unit} is on the plan`);
        const inside = TOUR.scenes.find((/** @type {{id: string}} */ x) => x.id === p.to);
        assert.equal(inside?.unit, p.unit, `${s.id}/${p.id} leads inside unit ${p.unit}`);
      }
    }
    if (s.unit == null) assert.ok(s.title, `${s.id} has a title`);
  }
  // the picture is labelled as an impression (CLAUDE.md: illustrative things are marked 示意)
  for (const l of Object.keys(TOUR.note)) assert.ok(TOUR.note[l].length > 0);
  assert.match(TOUR.note.zh ?? '', /示意/);
});

test('every spot has an outline on both picture formats', { skip: !TOUR }, () => {
  const SPOTS = JSON.parse(fs.readFileSync('src/tour/spots.json', 'utf8'));
  for (const s of TOUR.scenes)
    for (const p of s.spots ?? [])
      for (const f of ['wide', 'tall']) {
        const poly = SPOTS[s.id]?.[f]?.[p.id];
        assert.ok(poly?.length >= 3, `${s.id}/${f}/${p.id}`);
        for (const [x, y] of poly) assert.ok(x >= -0.5 && x <= 1.5 && y >= -0.5 && y <= 1.5);
      }
});

test('every photograph, clip and turn the tour can ask for is in public/tour', { skip: !TOUR }, () => {
  // dusk always; the day set too once tour.day is on (src/tour/tour.js picks by the map's light)
  const sets = TOUR.day ? ['', '-day'] : [''];
  const missing = [];
  for (const set of sets)
    for (const fmt of ['wide', 'tall']) {
      for (const s of TOUR.scenes) {
        const f = `public/tour/${s.id}-${fmt}${set}.webp`;
        if (!fs.existsSync(f)) missing.push(f);
        // a view that turns: its frames, on sheets
        if (s.turn)
          for (let k = 0; k < TURN.frames / TURN.per; k++) {
            const g = `public/tour/${s.id}-turn-${fmt}${set}-${k}.webp`;
            if (!fs.existsSync(g)) missing.push(g);
          }
      }
      // a clip not made yet (video: false) is a push into the pick on the page
      for (const c of TOUR.clips.filter((/** @type {{video?: boolean}} */ c) => c.video !== false))
        for (const [a, b] of [
          [c.from, c.to],
          [c.to, c.from],
        ]) {
          const f = `public/tour/${clipName(a, b, fmt)}${set}.mp4`;
          if (!fs.existsSync(f)) missing.push(f);
        }
    }
  assert.deepEqual(missing, []);
});

test('a turn frame is found on its sheet', () => {
  assert.deepEqual(cell(0), { sheet: 0, col: 0, row: 0 });
  assert.deepEqual(cell(5), { sheet: 0, col: 1, row: 1 });
  assert.deepEqual(cell(TURN.per), { sheet: 1, col: 0, row: 0 });
  assert.deepEqual(cell(TURN.frames - 1), {
    sheet: TURN.frames / TURN.per - 1,
    col: TURN.cols - 1,
    row: TURN.per / TURN.cols - 1,
  });
});

test('a drag across the picture runs the whole turn, and stops at its ends', () => {
  assert.equal(scrub(0, 1000, 1000), TURN.frames - 1);
  assert.equal(scrub(0, -50, 1000), 0);
  assert.equal(scrub(TURN.frames - 1, 500, 1000), TURN.frames - 1);
  assert.equal(scrub(0, 500, 1000, -1), 0);
  assert.equal(scrub(TURN.frames - 1, 500, 1000, -1), Math.round((TURN.frames - 1) / 2));
});

test('the letter of a home sits in the middle of its outline', () => {
  assert.deepEqual(
    centre([
      [0.2, 0.2],
      [0.4, 0.2],
      [0.4, 0.6],
      [0.2, 0.6],
    ]).map((v) => +v.toFixed(6)),
    [0.3, 0.4],
  );
});
