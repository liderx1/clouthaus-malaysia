// Cuts the photo views into one video for social posts, the way #view=auto plays them on the site: each scene is held
// with the next pick drawn on the photograph, then the clip flies to it. The held pictures are screenshots of the real
// tour page (so the outlines, labels and the artist's-impression note are exactly what visitors see); the clips are the
// files in public/tour, with the same note laid over them.
//
//   node scripts/tour/reel.mjs                 # 9:16 for Reels / Shorts → .capture/reel-tall-en.mp4
//   node scripts/tour/reel.mjs --fmt=wide      # 16:9 → .capture/reel-wide-en.mp4
//   node scripts/tour/reel.mjs --lang=zh       # in another of the site's languages
//
// Needs the site running (BASE_URL, default http://localhost:3000), ffmpeg, and Google Chrome (CHROME=/path/to/chrome).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import puppeteer from 'puppeteer-core';

import { clipName, reel } from '../../src/map/core/tour.js';

const args = process.argv.slice(2);
const opt = (/** @type {string} */ k) => args.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const TOUR = JSON.parse(fs.readFileSync('site.config.json', 'utf8')).tour;
const BASE = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/$/, '');
const CHROME =
  process.env.CHROME ||
  (process.platform === 'darwin'
    ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
    : '/usr/bin/google-chrome');
const FMT = opt('fmt') === 'wide' ? 'wide' : 'tall';
const LANG = opt('lang') ?? 'en';
// the page is shot at half size and twice the pixel density: the layout of a phone (or a laptop), the sharpness of 1080p
const [W, H] = FMT === 'wide' ? [960, 540] : [540, 960];
const FPS = 24;
/** seconds a scene is held before its pick lights up, and with it lit */
const PLAIN = 1.4;
const LIT = 1.8;
const LAST = 2.6;
const OUT = path.resolve('.capture', `reel-${FMT}-${LANG}.mp4`);
const TMP = path.resolve('.capture', 'reel');
fs.rmSync(TMP, { recursive: true, force: true });
fs.mkdirSync(TMP, { recursive: true });

const seq = reel(TOUR.clips, TOUR.start);
console.log('reel', seq.join(' → '));

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'],
});
const page = await browser.newPage();
await page.setViewport({
  width: W,
  height: H,
  deviceScaleFactor: 2,
  isMobile: FMT === 'tall',
  hasTouch: FMT === 'tall',
});
await page.evaluateOnNewDocument((l) => localStorage.setItem('eko-lang', l), LANG);
// the map's panels and labels stay off the video: only the photograph, its picks, the title and the note. Where a
// pick's name does not fit on the photograph (phones), its chip under the title is the only one shown, while it is lit.
const CLEAN = `.top, #panel, #labels, .compass, .scale, .ui-toggle, .route-note, .film-live, .film-back {
    visibility: hidden !important; }
  .film-cap { top: max(24px, env(safe-area-inset-top)) !important; }
  .film-choice:not(.is-lit), .film-choice--open { display: none !important; }`;

/** open the tour at a scene and wait until its photograph is in and its outlines are drawn */
async function show(/** @type {string} */ id) {
  // a fresh page each time: a change of hash alone would keep the styles added for the last shot
  await page.goto('about:blank');
  await page.goto(`${BASE}/#view=${id}`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    (want) => {
      const img = /** @type {HTMLImageElement | null} */ (document.querySelector('.film-still'));
      return (
        !!document.querySelector('.film.is-on') &&
        img?.complete &&
        img.naturalWidth > 0 &&
        img.src.includes(`/${want}-`)
      );
    },
    { timeout: 60000, polling: 200 },
    id,
  );
  await page.addStyleTag({ content: CLEAN });
  await new Promise((r) => setTimeout(r, 2200));
}

/** @type {string[]} */
const parts = [];
const enc = ['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-r', String(FPS), '-crf', '20', '-preset', 'medium', '-an'];
const ff = (/** @type {string[]} */ a) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...a], { stdio: 'inherit' });
const hold = (/** @type {string} */ png, /** @type {number} */ s, fade = false) => {
  const out = path.join(TMP, `${String(parts.length).padStart(2, '0')}.mp4`);
  const vf = `scale=${W * 2}:${H * 2},format=yuv420p${fade ? `,fade=t=out:st=${s - 0.8}:d=0.8` : ''}`;
  ff(['-loop', '1', '-t', String(s), '-i', png, '-vf', vf, ...enc, out]);
  parts.push(out);
};

for (const [i, id] of seq.entries()) {
  await show(id);
  const plain = path.join(TMP, `${i}-${id}.png`);
  await page.screenshot({ path: plain });
  const to = seq[i + 1];
  if (!to) {
    hold(plain, LAST, true);
    break;
  }
  // the pick that leads on, lit as the auto tour lights it; a way back has no pick on the photograph
  const spot = TOUR.scenes
    .find((/** @type {any} */ s) => s.id === id)
    ?.spots?.find((/** @type {any} */ p) => p.to === to);
  if (spot) {
    hold(plain, PLAIN);
    await page.evaluate((sid) => {
      for (const n of document.querySelectorAll(`[data-spot="${sid}"]`)) n.classList.add('is-lit');
    }, spot.id);
    await new Promise((r) => setTimeout(r, 700));
    const lit = path.join(TMP, `${i}-${id}-lit.png`);
    await page.screenshot({ path: lit });
    hold(lit, LIT);
  } else hold(plain, PLAIN + LIT * 0.5);

  // the note alone, on a clear background, to lay over the clip
  const note = path.join(TMP, `${i}-note.png`);
  await page.addStyleTag({
    content: `*, *::before, *::after { visibility: hidden !important; }
      *:not(.film-note), *::before, *::after { background: transparent !important; }
      .film-note, .film-note * { visibility: visible !important; }`,
  });
  await page.screenshot({ path: note, omitBackground: true });
  const clip = path.resolve('public/tour', `${clipName(id, to, FMT)}.mp4`);
  if (!fs.existsSync(clip)) throw new Error(`missing clip ${clip}`);
  const out = path.join(TMP, `${String(parts.length).padStart(2, '0')}.mp4`);
  ff([
    '-i',
    clip,
    '-i',
    note,
    '-filter_complex',
    `[0]scale=${W * 2}:${H * 2}:flags=lanczos[v];[v][1]overlay`,
    ...enc,
    out,
  ]);
  parts.push(out);
}
await browser.close();

const list = path.join(TMP, 'list.txt');
fs.writeFileSync(list, parts.map((p) => `file '${p}'`).join('\n'));
ff(['-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', '-movflags', '+faststart', OUT]);
console.log('reel', path.relative(process.cwd(), OUT));
