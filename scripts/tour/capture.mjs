// Films the source frames of the cinematic tour from the 3D map, at the fixed cameras in site.config.json → tour.
// Each frame is the "image 1" of a photoreal still (see docs/tour.md): the photo model keeps the camera, the framing
// and every part where it stands, and only changes materials and light. The floor bands that can be chosen on a photo
// are projected through the same camera and written to src/tour/spots.json.
//
//   node scripts/build-map.mjs --capture     # the map with the film-camera hooks (.capture/map.js), once per change
//   node scripts/tour/capture.mjs            # every scene: 16:9 (wide) and 9:16 (tall) → .capture/frames
//   node scripts/tour/capture.mjs --only=tower,pool --size=960x540        # a quick look at some scenes
//   node scripts/tour/capture.mjs --clips    # the camera moves between scenes too → .capture/previs (needs ffmpeg)
//   node scripts/tour/capture.mjs --turns    # each scene's `turn` (orbit or look round) → .capture/previs/<scene>-turn-<fmt>.mp4
//   node scripts/tour/capture.mjs --shots=file.json                       # try cameras without touching the config
//   node scripts/tour/capture.mjs --spots    # only the outlines of the picks (src/tour/spots.json), no frames
//
// Needs the site running (BASE_URL, default http://localhost:3000) and Google Chrome (CHROME=/path/to/chrome).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import puppeteer from 'puppeteer-core';

import { outline } from './outline.mjs';

const args = process.argv.slice(2);
const opt = (/** @type {string} */ k) => args.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const SITE = JSON.parse(fs.readFileSync('site.config.json', 'utf8'));
const TOUR = opt('shots') ? JSON.parse(fs.readFileSync(String(opt('shots')), 'utf8')) : SITE.tour;
if (!TOUR?.scenes?.length) throw new Error('site.config.json has no tour.scenes');
const BASE = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/$/, '');
const CHROME =
  process.env.CHROME ||
  (process.platform === 'darwin'
    ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
    : '/usr/bin/google-chrome');
const OUT = opt('out') ?? '.capture';
const only = opt('only')?.split(',');
const sizeArg = opt('size')?.split('x').map(Number);
/** the two pictures of every scene: 16:9 for screens held wide, 9:16 for phones */
const FORMATS = sizeArg
  ? [{ k: sizeArg[0] >= sizeArg[1] ? 'wide' : 'tall', w: sizeArg[0], h: sizeArg[1] }]
  : [
      { k: 'wide', w: 1920, h: 1080 },
      { k: 'tall', w: 1080, h: 1920 },
    ].filter((f) => !opt('format') || opt('format') === f.k);
const FPS = 24;
const MAP = path.resolve('.capture/map.js');
if (!fs.existsSync(MAP)) throw new Error('run `node scripts/build-map.mjs --capture` first');
fs.mkdirSync(path.join(OUT, 'frames'), { recursive: true });

const browser = await puppeteer.launch({
  executablePath: CHROME,
  args:
    process.platform === 'darwin' && !process.env.CPU_WEBGL
      ? ['--use-angle=metal', '--ignore-gpu-blocklist']
      : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-sandbox'],
  headless: 'new',
  protocolTimeout: 900000,
});
/** a scene's camera in one format: its own `wide` / `tall`, with the scene's set */
const shotOf = (/** @type {any} */ s, /** @type {string} */ k) => ({
  id: s.id,
  night: s.night ?? TOUR.night ?? 1,
  set: s.set,
  hideMain: s.hideMain,
  cutaway: s.cutaway,
  inside: s.inside,
  ...(s[k] ?? s.wide),
});
const SPOTS_FILE = 'src/tour/spots.json';
/** @type {Record<string, any>} */
const spots = !opt('shots') && fs.existsSync(SPOTS_FILE) ? JSON.parse(fs.readFileSync(SPOTS_FILE, 'utf8')) : {};
try {
  for (const f of FORMATS) {
    const page = await browser.newPage();
    await page.setViewport({ width: f.w, height: f.h, deviceScaleFactor: 1 });
    await page.setRequestInterception(true);
    page.on('request', (r) =>
      new URL(r.url()).pathname === '/map/map.js'
        ? r.respond({ status: 200, contentType: 'text/javascript', body: fs.readFileSync(MAP) })
        : r.continue(),
    );
    page.on('pageerror', (e) => console.error('page:', e.message));
    await page.goto(`${BASE}/?test`, { waitUntil: 'domcontentloaded', timeout: 300000 });
    await page.waitForSelector('#preload.is-done', { timeout: 600000 });
    // the scene only: no panels, labels, compass or pin
    await page.addStyleTag({ content: 'body > *:not(#stage) { display: none !important }' });
    // sky, reflections and the trees near the camera load after the first frame
    await new Promise((r) => setTimeout(r, 6000));
    const still = async (/** @type {string} */ file) => {
      await page.screenshot({ path: /** @type {`${string}.png`} */ (file), type: 'png' });
    };
    for (const s of TOUR.scenes) {
      if (only && !only.includes(s.id)) continue;
      const shot = shotOf(s, f.k);
      await page.evaluate((x) => /** @type {any} */ (window).__cap.shot(x), shot);
      await new Promise((r) => setTimeout(r, 1500)); // the trees near a new camera are swapped in over a few frames
      await page.evaluate(() => /** @type {any} */ (window).__cap.frames(2));
      const file = path.join(OUT, 'frames', `${s.id}-${f.k}.png`);
      if (!args.includes('--spots')) (await still(file), console.log(`frame ${file}`));
      if (s.cutaway != null && !s.inside) {
        // the cut-away floor: every unit's outline on the picture, straight from the 3D (no mask: nothing stands over it)
        const got = await page.evaluate(() => /** @type {any} */ (window).__cap.units());
        (spots[s.id] ??= {})[f.k] = Object.fromEntries(Object.entries(got).map(([n, v]) => [`unit-${n}`, v]));
        console.log(`units ${s.id}-${f.k}: ${Object.keys(got).length}`);
      }
      if (s.spots?.some((/** @type {any} */ x) => x.band)) {
        // each pick's outline: the part of its slice of the building that is not hidden behind anything nearer, traced
        // from a mask at half size; the slice's whole outline if all of it is hidden
        const mw = Math.round(f.w / 2),
          mh = Math.round(f.h / 2);
        /** @type {Record<string, [number, number][]>} */
        const got = {};
        for (const x of s.spots.filter((/** @type {any} */ x) => x.band)) {
          const bits = await page.evaluate(
            (b, w, h) => /** @type {any} */ (window).__cap.mask(b[0], b[1], w, h),
            x.band,
            mw,
            mh,
          );
          const m = Uint8Array.from(bits, (c) => (c === '1' ? 1 : 0));
          got[x.id] =
            outline(m, mw, mh) ??
            (await page.evaluate((b) => /** @type {any} */ (window).__cap.band(b[0], b[1]), x.band));
        }
        (spots[s.id] ??= {})[f.k] = got;
        console.log(
          `spots ${s.id}-${f.k}: ${Object.entries(got)
            .map(([k, v]) => `${k} ${v.length}`)
            .join(', ')}`,
        );
      }
    }
    // the camera moves: a straight line from one scene's camera to the next, eased at both ends
    if (args.includes('--clips'))
      for (const c of TOUR.clips ?? []) {
        if (only && !only.includes(`${c.from}-${c.to}`)) continue;
        const [a, b] = [c.from, c.to].map((id) => TOUR.scenes.find((/** @type {any} */ s) => s.id === id));
        const A = shotOf(a, f.k),
          B = shotOf(b, f.k);
        const n = Math.round((c.seconds ?? 4) * FPS);
        const dir = path.join(OUT, 'previs', `${a.id}-${b.id}-${f.k}`);
        fs.rmSync(dir, { recursive: true, force: true });
        fs.mkdirSync(dir, { recursive: true });
        // both ends in world coordinates, so the line between them is straight
        const [pa, ta, pb, tb] = await page.evaluate(
          (x, y) => {
            const cap = /** @type {any} */ (window).__cap;
            const w = (/** @type {any} */ q) => (Array.isArray(q) ? q : q.on ? cap.local(q.on) : q.at);
            return [w(x.p), w(x.t), w(y.p), w(y.t)];
          },
          A,
          B,
        );
        await page.evaluate((x) => /** @type {any} */ (window).__cap.shot(x), { ...B, p: pa, t: ta, fov: A.fov });
        for (let i = 0; i <= n; i++) {
          const k = i / n,
            e = k * k * (3 - 2 * k);
          const mix = (/** @type {number[]} */ u, /** @type {number[]} */ v) => u.map((q, j) => q + (v[j] - q) * e);
          await page.evaluate((x) => /** @type {any} */ (window).__cap.move(x, 2), {
            p: mix(pa, pb),
            t: mix(ta, tb),
            fov: (A.fov ?? 42) + ((B.fov ?? 42) - (A.fov ?? 42)) * e,
          });
          await still(path.join(dir, `${String(i).padStart(4, '0')}.png`));
        }
        const mp4 = path.join(OUT, 'previs', `${a.id}-${b.id}-${f.k}.mp4`);
        execFileSync('ffmpeg', [
          '-y',
          '-loglevel',
          'error',
          '-framerate',
          String(FPS),
          '-i',
          path.join(dir, '%04d.png'),
          '-c:v',
          'libx264',
          '-pix_fmt',
          'yuv420p',
          '-crf',
          '18',
          mp4,
        ]);
        console.log(`previs ${mp4}`);
      }
    // the turns: from a scene's camera, round the building (`orbit`) or round where the camera stands (`look`), at an
    // even speed, so that a drag across the screen can scrub through the photoreal clip made from it
    if (args.includes('--turns'))
      for (const s of TOUR.scenes) {
        if (!s.turn || (only && !only.includes(s.id))) continue;
        const A = shotOf(s, f.k);
        const n = Math.round((s.turn.seconds ?? 4) * FPS);
        const dir = path.join(OUT, 'previs', `${s.id}-turn-${f.k}`);
        fs.rmSync(dir, { recursive: true, force: true });
        fs.mkdirSync(dir, { recursive: true });
        const [pa, ta] = await page.evaluate((x) => {
          const cap = /** @type {any} */ (window).__cap;
          const w = (/** @type {any} */ q) => (Array.isArray(q) ? q : q.on ? cap.local(q.on) : q.at);
          return [w(x.p), w(x.t)];
        }, A);
        await page.evaluate((x) => /** @type {any} */ (window).__cap.shot(x), { ...A, p: pa, t: ta });
        await new Promise((r) => setTimeout(r, 1500));
        const orbit = s.turn.mode !== 'look';
        for (let i = 0; i <= n; i++) {
          const a = ((s.turn.deg * i) / n) * (Math.PI / 180);
          // the point that moves turns round the one that stays, about the vertical
          const [c, m] = orbit ? [ta, pa] : [pa, ta];
          const dx = m[0] - c[0],
            dy = m[1] - c[1];
          const q = [c[0] + dx * Math.cos(a) - dy * Math.sin(a), c[1] + dx * Math.sin(a) + dy * Math.cos(a), m[2]];
          await page.evaluate((x) => /** @type {any} */ (window).__cap.move(x, 2), {
            p: orbit ? q : pa,
            t: orbit ? ta : q,
            fov: A.fov ?? 42,
          });
          await still(path.join(dir, `${String(i).padStart(4, '0')}.png`));
        }
        const mp4 = path.join(OUT, 'previs', `${s.id}-turn-${f.k}.mp4`);
        execFileSync('ffmpeg', [
          ...['-y', '-loglevel', 'error', '-framerate', String(FPS), '-i', path.join(dir, '%04d.png')],
          ...['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18', mp4],
        ]);
        console.log(`previs ${mp4}`);
      }
    await page.close();
  }
} finally {
  await browser.close();
}
if (!opt('shots') && !sizeArg && Object.keys(spots).length) {
  fs.mkdirSync(path.dirname(SPOTS_FILE), { recursive: true });
  fs.writeFileSync(SPOTS_FILE, JSON.stringify(spots) + '\n');
  console.log(`spots ${SPOTS_FILE}`);
}
