// Outlines of the film tour's picks, traced from the 3D map's masks (scripts/tour/outline.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { outline, simplify, trace } from '../../scripts/tour/outline.mjs';

/** a mask from rows of '#' and '.' */
const mask = (/** @type {string[]} */ rows) => {
  const w = rows[0].length,
    h = rows.length;
  return { m: Uint8Array.from(rows.join('').split(''), (c) => (c === '#' ? 1 : 0)), w, h };
};

test('a rectangle traces to its four corners', () => {
  const { m, w, h } = mask(['......', '.####.', '.####.', '.####.', '......']);
  const p = simplify(trace(m, w, h), 0.5);
  assert.deepEqual(new Set(p.map((q) => q.join())), new Set(['1,1', '4,1', '4,3', '1,3']));
});

test('an L-shape (a slice partly hidden by a nearer tower) keeps its inner corner', () => {
  const { m, w, h } = mask(['#####...', '#####...', '##......', '##......', '##......']);
  const p = simplify(trace(m, w, h), 0.5);
  const has = (/** @type {number} */ x, /** @type {number} */ y) => p.some((q) => q[0] === x && q[1] === y);
  assert.ok(has(4, 1) && has(1, 4) && has(0, 0) && has(0, 4), 'outer corners');
  // the inner corner is kept (cut across one pixel, as pixel centres are traced)
  assert.ok(
    p.some(([x, y]) => x >= 1 && x <= 2 && y >= 1 && y <= 2),
    'inner corner',
  );
  assert.ok(p.length <= 8);
});

test('only the biggest patch is outlined; nothing gives null', () => {
  const { m, w, h } = mask(['#.......', '........', '...####.', '...####.', '...####.']);
  const p = trace(m, w, h);
  assert.ok(p.every(([x, y]) => x >= 3 && y >= 2));
  const empty = mask(['....', '....']);
  assert.equal(outline(empty.m, empty.w, empty.h), null);
});

test('outlines come out as fractions of the picture', () => {
  const { m, w, h } = mask(['....', '.##.', '.##.', '....']);
  for (const [x, y] of /** @type {[number, number][]} */ (outline(m, w, h)))
    assert.ok(x > 0 && x < 1 && y > 0 && y < 1);
});
