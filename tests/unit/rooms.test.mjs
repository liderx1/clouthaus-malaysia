// Cameras inside a home, found from the developer's plan (scripts/tour/rooms.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { blockers, crosses, glassSides, homeShots, inside, roomBox, standpoint } from '../../scripts/tour/rooms.mjs';

/** a 4 × 3 m room with its walls as thin boxes */
const square = /** @type {[number, number][]} */ ([
  [0, 0],
  [4, 0],
  [4, 3],
  [0, 3],
]);

test('blockers keeps real walls and the outline, and drops wall scraps', () => {
  const b = blockers(
    [
      [1, 1, 1.2, 2],
      [3, 1, 3.1, 1.2],
    ],
    square,
  );
  // one wall (the scrap is under 0.5 m) and four outline edges
  assert.equal(b.length, 5);
});

test('roomBox reaches to the nearest wall each way', () => {
  const r = roomBox([2, 1.5], blockers([], square));
  assert.ok(Math.abs(r.u0) < 0.1 && Math.abs(r.u1 - 4) < 0.1, `u ${r.u0} ${r.u1}`);
  assert.ok(Math.abs(r.v0) < 0.1 && Math.abs(r.v1 - 3) < 0.1, `v ${r.v0} ${r.v1}`);
});

test('glassSides finds the side that meets the unit outline', () => {
  const sides = glassSides({ u0: 0, u1: 4, v0: 0, v1: 3 }, [
    [-10, 3],
    [10, -20],
  ]);
  assert.deepEqual(sides, ['+v']);
});

test('crosses and inside', () => {
  const box = { u0: 1, u1: 2, v0: 1, v1: 2 };
  assert.ok(crosses([0, 1.5], [3, 1.5], box));
  assert.ok(!crosses([0, 0], [3, 0], box));
  assert.ok(inside([2, 1.5], square));
  assert.ok(!inside([5, 1.5], square));
});

test('a standpoint sees its target past a wall, and stands in the room', () => {
  const boxes = blockers([[2, 0, 2.1, 2.2]], square);
  const p = standpoint([3.5, 1], square, boxes, { far: 4 });
  assert.ok(p, 'found');
  assert.ok(inside(p, square));
  for (const b of boxes) assert.ok(!crosses(p, [3.5, 1], b), 'clear line of sight');
});

test('every home on the real plan gets a living room, and no camera stands outside its home', () => {
  const P = JSON.parse(fs.readFileSync(new URL('../../public/map/plate.json', import.meta.url), 'utf8'));
  let n = 0;
  for (const u of P.units) {
    if (u.upper) continue;
    const shots = homeShots(u, P.walls, P.bbox, 0);
    assert.ok(
      shots.some((s) => s.room === 'living'),
      `unit ${u.unit} has a living room shot`,
    );
    for (const { cam } of shots) {
      assert.ok(inside([cam.p[0], cam.p[1]], u.poly), `unit ${u.unit} camera inside`);
      assert.ok(cam.p[2] > 1 && cam.p[2] < 3, 'eye under the 3.0 m ceiling');
    }
    n += shots.length;
  }
  assert.ok(n >= 40, `${n} room shots`);
});
