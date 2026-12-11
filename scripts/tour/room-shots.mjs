// Writes the cameras of every room of every home on the typical floor (scripts/tour/rooms.mjs) as capture shots:
//   node scripts/tour/room-shots.mjs > .capture/rooms.json
//   node scripts/tour/capture.mjs --shots=.capture/rooms.json --format=wide
import fs from 'node:fs';
import { homeShots } from './rooms.mjs';

const P = JSON.parse(fs.readFileSync('public/map/plate.json', 'utf8'));
const SITE = JSON.parse(fs.readFileSync('site.config.json', 'utf8'));
// the floor the rooms are shown on, and its height (3.8 m floor to floor)
const LEVEL = 48;
const floor = LEVEL * 3.8;
const r = (/** @type {number[]} */ a) => a.map((x) => +x.toFixed(2));
const scenes = [];
for (const u of P.units) {
  if (u.upper) continue;
  for (const { room, cam } of homeShots(u, P.walls, P.bbox, floor)) {
    const at = { p: { on: r(cam.p) }, t: { on: r(cam.t) }, near: 0.2 };
    scenes.push({
      id: `home-${u.unit}-${room}`,
      unit: u.unit,
      room,
      cutaway: LEVEL,
      inside: true,
      hideMain: true,
      wide: { ...at, fov: cam.fov },
      tall: { ...at, fov: cam.fov + 14 },
    });
  }
}
process.stdout.write(JSON.stringify({ night: SITE.tour.night, scenes, clips: [] }, null, 1));
