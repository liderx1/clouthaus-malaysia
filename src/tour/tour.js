// Photo views: the 3D map wears photographs. Each one is made from a frame of the 3D model at a fixed camera
// (scripts/tour/capture.mjs, then an image model keeps the frame's composition and adds materials and light), so the
// map can put its own camera exactly where the photograph was taken and show the picture over it. The map's labels
// stay on top and line up with it. When the visitor drags, zooms or flies anywhere, the photograph fades and the live
// 3D carries on from the same view. On the photograph the visitor picks one thing (its outline comes from the 3D
// model, src/tour/spots.json): a pick plays a short AI clip to the next view, or opens that home type / facility on
// the map. Views inside the building (a roof deck, a lounge) are photographs only, with a way back. The pictures are
// labelled as an artist's impression whenever one is shown. The method: docs/tour.md.
// `#view` opens the first view, `#view=<scene>` a view, `#view=auto` plays them all for a screen recording.
// Bundled on its own into public/map/tour.js (scripts/build-map.mjs).
import SITE from '../../site.config.json';
import SPOTS from './spots.json';
import CSS from './tour.css';
import { anchor, clipName, coverFov, formatFor, readView, reel, route } from '../map/core/tour.js';

/** @typedef {{ [lang: string]: string }} Text */
/** @typedef {{ id: string, to?: string, store?: string, label: Text, side?: 'left' | 'right', at?: number }} Spot */
/** @typedef {{ p: number[] | { on: number[] }, t: number[], fov: number }} Cam */
/** @typedef {{ id: string, title: Text, titleDay?: Text, store?: string, hideMain?: boolean, spots?: Spot[], wide: Cam, tall?: Cam }} Scene */
/** @typedef {{ label: Text, note: Text, start: string, day?: boolean, scenes: Scene[], clips: { from: string, to: string }[] }} Tour */
/** @typedef {{ S: any, camera: any, controls: any }} Map3D */

const TOUR = /** @type {Tour | undefined} */ (/** @type {any} */ (SITE).tour);
const OUTLINES = /** @type {Record<string, Record<string, Record<string, [number, number][]>>>} */ (
  /** @type {unknown} */ (SPOTS)
);
const MEDIA = '/tour/';
const HOLD = 3200; // ms on each photograph in the automatic run
const MARK = 1400; // ms the next pick is lit before its clip plays
const FOV = 42; // the map's own field of view, eased back to after a photograph
const UI = /** @type {Record<string, Record<string, string>>} */ ({
  en: { back: 'Back', open: 'See it on the 3D map', live: 'Drag to explore in 3D' },
  zh: { back: '返回', open: '在 3D 地图中查看', live: '拖动即可进入 3D' },
  'zh-TW': { back: '返回', open: '在 3D 地圖中查看', live: '拖曳即可進入 3D' },
  ms: { back: 'Kembali', open: 'Lihat pada peta 3D', live: 'Seret untuk meneroka dalam 3D' },
});

if (TOUR?.scenes?.length) start(TOUR);

/** @param {Tour} tour */
function start(tour) {
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.append(style);
  const SCENES = new Map(tour.scenes.map((s) => [s.id, s]));
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const TEST = new URLSearchParams(location.search).has('test');
  const map = () => /** @type {Map3D | undefined} */ (/** @type {any} */ (window).__map);

  const lang = () => {
    const l = document.documentElement.lang;
    return l === 'zh-Hant-TW' ? 'zh-TW' : l.startsWith('zh') ? 'zh' : l;
  };
  const t = (/** @type {Text | undefined} */ x) => (x ? (x[lang()] ?? x.en ?? Object.values(x)[0] ?? '') : '');
  const ui = (/** @type {string} */ k) => (UI[lang()] ?? UI.en)[k] ?? UI.en[k];
  const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));

  // ---- the map rests while a photograph covers it: its animation frames wait until the visitor does something ----
  const raf = window.requestAnimationFrame.bind(window);
  /** @type {FrameRequestCallback[] | null} */
  let held = null;
  window.requestAnimationFrame = (cb) => (held ? (held.push(cb), 0) : raf(cb));
  const resume = () => {
    if (!held) return;
    const q = held;
    held = null;
    for (const cb of q) raf(cb);
    // the map's frame-rate watch skips the gap, as after a hidden tab
    document.dispatchEvent(new Event('visibilitychange'));
  };
  let restT = 0;
  /** rest the map a moment after the photograph is fully in, unless something moves first */
  const restSoon = () => {
    clearTimeout(restT);
    restT = window.setTimeout(() => {
      if (shown && !busy && !held) held = [];
    }, 1600);
  };

  // ---- the layer: between the 3D canvas and the map's labels ----
  const el = document.createElement('div');
  el.className = 'film';
  el.innerHTML = `
    <div class="film-frame">
      <img class="film-still" alt="" decoding="async">
      <img class="film-still film-next" alt="" decoding="async">
      <svg class="film-spots" preserveAspectRatio="none" aria-hidden="true"></svg>
      <div class="film-tags"></div>
    </div>
    <div class="film-cap">
      <button class="film-btn film-back" type="button"><span aria-hidden="true">‹</span><span class="film-t" data-k="back"></span></button>
      <h2 class="film-title" aria-live="polite"></h2>
      <p class="film-note"></p>
      <p class="film-live"></p>
      <div class="film-choices"></div>
    </div>`;
  const stage = document.getElementById('stage');
  (stage?.parentNode ?? document.body).insertBefore(el, stage?.nextSibling ?? null);
  const $ = (/** @type {string} */ s) => /** @type {HTMLElement} */ (el.querySelector(s));
  const frame = $('.film-frame'),
    still = /** @type {HTMLImageElement} */ ($('.film-still')),
    next = /** @type {HTMLImageElement} */ ($('.film-next')),
    svg = /** @type {SVGSVGElement} */ (/** @type {unknown} */ ($('.film-spots'))),
    tags = $('.film-tags'),
    choices = $('.film-choices'),
    title = $('.film-title'),
    back = /** @type {HTMLButtonElement} */ ($('.film-back')),
    note = $('.film-note'),
    live = $('.film-live');

  /** @type {'wide' | 'tall'} */
  let fmt = formatFor(innerWidth, innerHeight);
  let scene = tour.start;
  let shown = false; // a photograph is on
  let busy = false; // a clip is playing
  let auto = false;
  let runId = 0;
  /** @type {{ p: any, t: any } | null} where the 3D camera was put for the photograph on show */
  let pose = null;

  /** the picture set that matches the map's light: day photographs by day when there are any, else dusk */
  const set = () => (tour.day && !document.body.classList.contains('is-night') ? '-day' : '');
  const stillUrl = (/** @type {string} */ id) => `${MEDIA}${id}-${fmt}${set()}.webp`;
  const clipUrl = (/** @type {string} */ a, /** @type {string} */ b) => `${MEDIA}${clipName(a, b, fmt)}${set()}.mp4`;
  const inside = (/** @type {string} */ id) => !!SCENES.get(id)?.hideMain;
  /** @type {Map<string, HTMLVideoElement>} */
  const clips = new Map();
  const prep = (/** @type {string} */ a, /** @type {string} */ b) => {
    const url = clipUrl(a, b);
    let v = clips.get(url);
    if (!v) {
      v = document.createElement('video');
      v.className = 'film-clip';
      v.muted = true;
      v.playsInline = true;
      v.preload = 'auto';
      v.setAttribute('aria-hidden', 'true');
      v.src = url;
      frame.insertBefore(v, svg);
      clips.set(url, v);
    }
    return v;
  };

  // ---- the 3D camera where the photograph was taken ----
  /** put the map's camera on a view's camera, with the field of view that matches the picture on this screen */
  function aim(/** @type {string} */ id) {
    const m = map(),
      s = SCENES.get(id);
    if (!m || !s || s.hideMain) return;
    const c = s[fmt] ?? s.wide,
      p = /** @type {number[]} */ (c.p);
    m.S.fly = null;
    m.S.zoomTo = null;
    m.controls.autoRotate = false;
    // the controls' leftover swing (auto-rotate, the end of a drag) is spent first, or it would carry the camera off
    const damp = m.controls.enableDamping;
    m.controls.enableDamping = false;
    m.controls.update();
    m.camera.position.set(p[0], p[2], -p[1]);
    m.controls.target.set(c.t[0], c.t[2], -c.t[1]);
    m.camera.fov = coverFov(c.fov, fmt === 'wide' ? 16 / 9 : 9 / 16, innerWidth / innerHeight);
    m.camera.updateProjectionMatrix();
    m.controls.update();
    m.controls.enableDamping = damp;
    pose = { p: m.camera.position.clone(), t: m.controls.target.clone() };
  }
  /** the 3D flight to a view (from the Photo chip), then its photograph */
  async function flyTo(/** @type {string} */ id) {
    const m = map(),
      s = SCENES.get(id);
    if (!m || !s) return;
    const c = s[fmt] ?? s.wide,
      p = /** @type {number[]} */ (c.p);
    resume();
    m.controls.autoRotate = false;
    m.S.zoomTo = null;
    m.S.fly = {
      t0: performance.now(),
      dur: 1600,
      fromP: m.camera.position.clone(),
      fromT: m.controls.target.clone(),
      toP: m.camera.position.clone().set(p[0], p[2], -p[1]),
      toT: m.controls.target.clone().set(c.t[0], c.t[2], -c.t[1]),
    };
    const fov0 = m.camera.fov,
      fov1 = coverFov(c.fov, fmt === 'wide' ? 16 / 9 : 9 / 16, innerWidth / innerHeight),
      t0 = performance.now();
    while (m.S.fly) {
      const k = Math.min(1, (performance.now() - t0) / 1600);
      m.camera.fov = fov0 + (fov1 - fov0) * k;
      m.camera.updateProjectionMatrix();
      await new Promise((r) => raf(r));
    }
    show(id);
  }

  // ---- watching the camera: any move the visitor makes hands the view back to the live 3D ----
  const watch = () => {
    const m = map();
    if (m) {
      // a flight started from the map's panels (a home type, Reset view) also takes the visitor out of a room
      if (shown && !busy && inside(scene) && m.S.fly) hide();
      else if (shown && pose && !busy && !inside(scene)) {
        if (m.camera.position.distanceToSquared(pose.p) > 0.01 || m.controls.target.distanceToSquared(pose.t) > 0.01)
          hide();
      } else if (!shown && Math.abs(m.camera.fov - FOV) > 0.05 && !m.S.fly) {
        // the photograph's field of view eases back to the map's own
        m.camera.fov += (FOV - m.camera.fov) * 0.06;
        m.camera.updateProjectionMatrix();
      }
    }
    raf(watch);
  };
  raf(watch);

  // ---- drawing a view ----
  function render() {
    const s = /** @type {Scene} */ (SCENES.get(scene));
    frame.dataset.fmt = fmt;
    if (!still.src.endsWith(stillUrl(scene))) still.src = stillUrl(scene);
    el.classList.toggle('is-room', !!s.hideMain);
    document.body.classList.toggle('film-room', shown && !!s.hideMain);
    title.textContent = t((set() && s.titleDay) || s.title);
    note.textContent = t(tour.note);
    live.textContent = s.hideMain ? '' : ui('live');
    back.hidden = !s.hideMain;
    for (const b of el.querySelectorAll('.film-t[data-k]'))
      b.textContent = ui(/** @type {HTMLElement} */ (b).dataset.k ?? '');
    const [W, H] = fmt === 'wide' ? [1920, 1080] : [1080, 1920];
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.innerHTML = '';
    tags.innerHTML = '';
    choices.innerHTML = '';
    for (const p of s.spots ?? []) {
      const poly = OUTLINES[scene]?.[fmt]?.[p.id];
      const pick = () => choose(p);
      const hover = (/** @type {Element} */ n) => {
        n.addEventListener('pointerenter', () => light(p.id, true));
        n.addEventListener('pointerleave', () => light(p.id, false));
      };
      if (poly) {
        const g = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
        g.setAttribute('points', poly.map(([x, y]) => `${(x * W).toFixed(1)},${(y * H).toFixed(1)}`).join(' '));
        g.setAttribute('class', 'film-spot');
        g.setAttribute('pathLength', '1');
        g.dataset.spot = p.id;
        g.addEventListener('click', pick);
        hover(g);
        svg.append(g);
        const [x, y] = anchor(poly, p.side, p.at);
        const tag = document.createElement('button');
        tag.type = 'button';
        tag.className = `film-tag film-tag--${p.side ?? 'right'}`;
        tag.dataset.spot = p.id;
        tag.style.left = `${x * 100}%`;
        tag.style.top = `${y * 100}%`;
        tag.innerHTML = '<i></i><span></span>';
        /** @type {HTMLElement} */ (tag.lastChild).textContent = t(p.label);
        tag.setAttribute('aria-label', t(p.label));
        tag.addEventListener('click', pick);
        hover(tag);
        tags.append(tag);
      }
      // the same pick as a button, for the keyboard, screen readers, and a label that does not fit on the picture
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'film-choice' + (p.store ? ' film-choice--open' : '');
      b.dataset.spot = p.id;
      b.textContent = t(p.label);
      b.addEventListener('click', pick);
      b.addEventListener('focus', () => light(p.id, true));
      b.addEventListener('blur', () => light(p.id, false));
      hover(b);
      choices.append(b);
    }
    if (s.store) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'film-choice film-choice--open';
      b.textContent = ui('open');
      b.addEventListener('click', () => openStore(/** @type {string} */ (s.store)));
      choices.append(b);
    }
    raf(fit);
    for (const p of s.spots ?? []) if (p.to) prep(scene, p.to);
  }

  /** a label that would run off the screen, or under the map's panels, moves to the other side of its outline; one
   * that still does not fit becomes a dot on the photograph, and its button shows instead */
  function fit() {
    const all = /** @type {HTMLElement[]} */ ([...tags.querySelectorAll('.film-tag')]);
    const panels = ['.top', '#panel', '.film-cap'].map((q) => document.querySelector(q)).filter(Boolean);
    const chip = (/** @type {HTMLElement} */ tag) =>
      /** @type {HTMLElement | null} */ (choices.querySelector(`[data-spot="${tag.dataset.spot}"]`));
    const off = (/** @type {HTMLElement} */ tag) => {
      const r = tag.getBoundingClientRect();
      if (r.left < 8 || r.right > innerWidth - 8 || r.top < 8 || r.bottom > innerHeight - 8) return true;
      return panels.some((e) => {
        const q = /** @type {Element} */ (e).getBoundingClientRect();
        return q.width > 0 && r.left < q.right && r.right > q.left && r.top < q.bottom + 4 && r.bottom > q.top - 4;
      });
    };
    const showTag = (/** @type {HTMLElement} */ tag, /** @type {boolean} */ on) => {
      tag.classList.toggle('is-dot', !on);
      tag.hidden = !on && off(tag);
      tag.tabIndex = on ? 0 : -1;
      const b = chip(tag);
      if (b) b.hidden = on;
    };
    for (const b of choices.querySelectorAll('[data-spot]')) /** @type {HTMLElement} */ (b).hidden = true;
    for (const tag of all) {
      tag.hidden = false;
      tag.classList.remove('is-dot');
      showTag(tag, true);
      if (!off(tag)) continue;
      tag.classList.toggle('film-tag--left');
      tag.classList.toggle('film-tag--right');
      if (off(tag)) showTag(tag, false);
    }
    // the button row grows as picks join it, so look twice
    for (const tag of all) if (!tag.classList.contains('is-dot') && off(tag)) showTag(tag, false);
    // a map label under a pick steps aside while the photograph is up
    const held = all.filter((tag) => !tag.hidden).map((tag) => tag.getBoundingClientRect());
    for (const l of document.querySelectorAll('#labels .lbl')) {
      l.classList.remove('film-under');
      const q = l.getBoundingClientRect();
      if (held.some((r) => r.left < q.right && r.right > q.left && r.top < q.bottom && r.bottom > q.top))
        l.classList.add('film-under');
    }
  }

  function light(/** @type {string} */ id, /** @type {boolean} */ on) {
    for (const n of el.querySelectorAll(`[data-spot="${id}"]`)) n.classList.toggle('is-lit', on);
  }

  // ---- on and off ----
  /** show a view's photograph over the map (the camera is put in place first, under it) */
  async function show(/** @type {string} */ id, mark = true) {
    scene = SCENES.has(id) ? id : tour.start;
    fmt = formatFor(innerWidth, innerHeight);
    aim(scene);
    render();
    try {
      await still.decode();
    } catch {}
    shown = true;
    el.classList.add('is-on');
    document.body.classList.add('film-on');
    document.body.classList.toggle('film-room', inside(scene));
    if (mark) history.replaceState(null, '', auto ? '#view=auto' : `#view=${scene}`);
    // the labels are placed again once the photograph and the page's fonts are in
    raf(fit);
    document.fonts?.ready.then(() => shown && fit());
    restSoon();
  }
  /** fade the photograph: the live 3D carries on from the same view */
  function hide() {
    if (!shown) return;
    shown = false;
    pose = null;
    runId++;
    auto = false;
    clearTimeout(restT);
    resume();
    el.classList.remove('is-on', 'is-room', 'is-flying');
    document.body.classList.remove('film-on', 'film-room');
    for (const l of document.querySelectorAll('.lbl.film-under')) l.classList.remove('film-under');
    for (const v of clips.values()) v.pause();
    if (readView(location.hash)) history.replaceState(null, '', location.pathname + location.search);
  }

  /** play the clip from the current view to `to`, then show `to` */
  async function fly(/** @type {string} */ to) {
    const from = scene;
    busy = true;
    clearTimeout(restT);
    if (!held) held = []; // the map rests under the clip
    el.classList.add('is-flying');
    next.src = stillUrl(to);
    const v = prep(from, to);
    let played = false;
    if (!reduced.matches) {
      try {
        v.currentTime = 0;
        await v.play();
        v.classList.add('is-on');
        await new Promise((r) => {
          v.onended = r;
          v.onerror = r;
          setTimeout(r, (v.duration || 6) * 1000 + 4000);
        });
        played = true;
      } catch {}
    }
    try {
      await next.decode();
    } catch {}
    if (!played) {
      next.classList.add('is-on');
      await sleep(700);
    }
    scene = to;
    still.src = next.src;
    try {
      await still.decode();
    } catch {}
    next.classList.remove('is-on');
    v.classList.remove('is-on');
    v.pause();
    aim(scene);
    el.classList.remove('is-flying');
    busy = false;
    render();
    history.replaceState(null, '', auto ? '#view=auto' : `#view=${scene}`);
    restSoon();
  }

  async function go(/** @type {string} */ to) {
    const path = route(tour.clips, scene, to);
    if (!path || busy) return;
    for (const s of path.slice(1)) await fly(s);
  }

  function choose(/** @type {Spot} */ p) {
    if (busy) return;
    if (auto) stopAuto();
    if (p.to) go(p.to);
    else if (p.store) openStore(p.store);
  }

  /** a home type or facility on the 3D map (the map reads #store=…): the photograph gives way */
  function openStore(/** @type {string} */ slug) {
    if (inside(scene)) {
      // from inside the building, the map takes over at the outside view the room was reached from
      const out = route(tour.clips, scene, tour.start)?.find((s) => !inside(s));
      if (out) aim(out);
    }
    hide();
    location.hash = `#store=${slug}`;
  }

  async function runAuto() {
    const id = ++runId;
    auto = true;
    const steps = reel(tour.clips, tour.start);
    await show(tour.start);
    runId = id;
    auto = true;
    await sleep(HOLD);
    for (let i = 1; i < steps.length && id === runId; i++) {
      const spot = SCENES.get(scene)?.spots?.find((p) => p.to === steps[i]);
      if (spot) light(spot.id, true);
      await sleep(MARK);
      if (id !== runId) return;
      await go(steps[i]);
      await sleep(HOLD);
    }
    if (id !== runId) return;
    el.dataset.done = '1';
    auto = false;
  }
  function stopAuto() {
    runId++;
    auto = false;
  }

  back.addEventListener('click', () => {
    if (busy) return;
    if (auto) stopAuto();
    const out = route(tour.clips, scene, tour.start)?.[1];
    if (out) go(out);
  });
  // a room inside the building: Escape goes back out
  addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && shown && inside(scene) && !busy) back.click();
  });
  // anything the visitor does wakes the map (a drag then moves the camera, and the photograph gives way)
  for (const k of ['pointerdown', 'wheel', 'keydown'])
    addEventListener(
      k,
      (e) => {
        if (!shown || busy) return;
        if (el.contains(/** @type {Node} */ (e.target)) && inside(scene)) return;
        resume();
        restSoon();
      },
      { capture: true, passive: true },
    );

  // the map's panels settle after the page loads (and fold on phones): the labels on the photograph follow
  const ro = new ResizeObserver(() => shown && !busy && fit());
  for (const q of ['.top', '#panel']) {
    const e = document.querySelector(q);
    if (e) ro.observe(e);
  }
  addEventListener('resize', () => {
    if (!shown || busy) return;
    const f = formatFor(innerWidth, innerHeight);
    if (f !== fmt) return void show(scene, false);
    aim(scene);
    fit();
  });
  // the page language, and day / night: the photograph follows
  new MutationObserver(() => {
    entry.querySelector('span').textContent = t(tour.label);
    if (shown && !busy) render();
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
  let night = document.body.classList.contains('is-night');
  new MutationObserver(() => {
    const n = document.body.classList.contains('is-night');
    if (n === night) return;
    night = n;
    if (shown && !busy && tour.day) render();
  }).observe(document.body, { attributes: true, attributeFilter: ['class'] });

  // ---- the way back to a photograph: a chip in the Explore row flies the 3D camera there ----
  const entry = document.createElement('button');
  entry.type = 'button';
  entry.className = 'chip film-entry';
  entry.innerHTML = '<i aria-hidden="true"></i><span></span>';
  entry.querySelector('span').textContent = t(tour.label);
  entry.addEventListener('click', () => {
    if (shown) return;
    // the exterior view nearest the camera
    const m = map();
    let best = tour.start,
      d = Infinity;
    for (const s of tour.scenes) {
      if (s.hideMain || !m) continue;
      const p = /** @type {number[]} */ ((s[fmt] ?? s.wide).p);
      const q = m.camera.position,
        dd = (q.x - p[0]) ** 2 + (q.y - p[2]) ** 2 + (q.z + p[1]) ** 2;
      if (dd < d) ((d = dd), (best = s.id));
    }
    flyTo(best);
  });
  const row = document.querySelector('[data-pane="go"] .hrow');
  row?.insertBefore(entry, row.firstChild);

  // ---- the first view: the site opens on the photograph, unless an address asks for something else ----
  const fromHash = () => {
    const f = readView(location.hash);
    if (!f) return;
    if (f.auto) runAuto();
    else show(f.scene ?? tour.start);
  };
  addEventListener('hashchange', fromHash);
  const ready = () => !!map() && !!document.querySelector('#preload.is-done');
  const begin = () => {
    if (readView(location.hash)) fromHash();
    else if (!TEST && !location.hash.replace(/^#/, '')) show(tour.start, false);
  };
  if (ready()) begin();
  else {
    const iv = setInterval(() => {
      if (!ready()) return;
      clearInterval(iv);
      begin();
    }, 150);
  }
}
