// The film tour: the building as a few photographs, joined by short camera flights. Each photograph is made from a
// frame of the 3D model (scripts/tour/capture.mjs, then an image model keeps the frame's composition and takes
// materials and light from a real photo), and each flight from the 3D camera move between two frames (docs/tour.md).
// On the photograph the visitor picks one thing: its outline is drawn from the 3D model's projection
// (src/tour/spots.json), so it sits on the right part of the picture. A pick plays the clip to the next scene, or
// opens that home type / facility on the 3D map. `#film` opens the tour, `#film=<scene>` a scene, `#film=auto` plays
// it by itself for a screen recording. The pictures are labelled as an artist's impression on every frame.
// Bundled on its own into public/map/tour.js (scripts/build-map.mjs); the 3D map is paused while the tour is open.
import SITE from '../../site.config.json';
import SPOTS from './spots.json';
import CSS from './tour.css';
import { anchor, clipName, formatFor, readFilm, reel, route } from '../map/core/tour.js';

/** @typedef {{ [lang: string]: string }} Text */
/** @typedef {{ id: string, to?: string, store?: string, label: Text, side?: 'left' | 'right', at?: number }} Spot */
/** @typedef {{ id: string, title: Text, store?: string, spots?: Spot[] }} Scene */
/** @typedef {{ label: Text, note: Text, start: string, scenes: Scene[], clips: { from: string, to: string }[] }} Tour */

const TOUR = /** @type {Tour | undefined} */ (/** @type {any} */ (SITE).tour);
const OUTLINES = /** @type {Record<string, Record<string, Record<string, [number, number][]>>>} */ (
  /** @type {unknown} */ (SPOTS)
);
const MEDIA = '/tour/';
const HOLD = 3200; // ms on each photograph in the automatic tour
const MARK = 1400; // ms the next pick is lit before its clip plays
const UI = /** @type {Record<string, Record<string, string>>} */ ({
  en: { back: 'Back', close: 'Close the tour', play: 'Play', stop: 'Stop', open: 'See it on the 3D map' },
  zh: { back: '返回', close: '关闭导览', play: '自动播放', stop: '停止', open: '在 3D 地图中查看' },
  'zh-TW': { back: '返回', close: '關閉導覽', play: '自動播放', stop: '停止', open: '在 3D 地圖中查看' },
  ms: { back: 'Kembali', close: 'Tutup lawatan', play: 'Main', stop: 'Henti', open: 'Lihat pada peta 3D' },
});

if (TOUR?.scenes?.length) start(TOUR);

/** @param {Tour} tour */
function start(tour) {
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.append(style);
  const SCENES = new Map(tour.scenes.map((s) => [s.id, s]));
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');

  /** the page language as the tour's key: en, zh, zh-TW, ms */
  const lang = () => {
    const l = document.documentElement.lang;
    return l === 'zh-Hant-TW' ? 'zh-TW' : l.startsWith('zh') ? 'zh' : l;
  };
  const t = (/** @type {Text | undefined} */ x) => (x ? (x[lang()] ?? x.en ?? Object.values(x)[0] ?? '') : '');
  const ui = (/** @type {string} */ k) => (UI[lang()] ?? UI.en)[k] ?? UI.en[k];

  // ---- the 3D map rests while the tour covers it: its animation frames wait until the tour closes ----
  const raf = window.requestAnimationFrame.bind(window);
  /** @type {FrameRequestCallback[] | null} */
  let held = null;
  window.requestAnimationFrame = (cb) => (held ? (held.push(cb), 0) : raf(cb));
  const resume = () => {
    const q = held ?? [];
    held = null;
    for (const cb of q) raf(cb);
    // the map's frame-rate watch skips the gap, as after a hidden tab
    document.dispatchEvent(new Event('visibilitychange'));
  };

  // ---- the overlay ----
  const el = document.createElement('div');
  el.className = 'film';
  el.hidden = true;
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.innerHTML = `
    <div class="film-frame">
      <img class="film-still" alt="" decoding="async">
      <img class="film-still film-next" alt="" decoding="async">
      <svg class="film-spots" preserveAspectRatio="none" aria-hidden="true"></svg>
      <div class="film-tags"></div>
    </div>
    <div class="film-top">
      <button class="film-btn film-back" type="button"><span aria-hidden="true">‹</span><span class="film-t" data-k="back"></span></button>
      <span class="film-gap"></span>
      <button class="film-btn film-play" type="button"><span class="film-t"></span></button>
      <button class="film-btn film-x" type="button"><span aria-hidden="true">×</span><span class="sr film-t" data-k="close"></span></button>
    </div>
    <div class="film-bottom"><h2 class="film-title" aria-live="polite"></h2><div class="film-choices"></div><p class="film-note"></p></div>`;
  document.body.append(el);
  const $ = (/** @type {string} */ s) => /** @type {HTMLElement} */ (el.querySelector(s));
  const frame = $('.film-frame'),
    still = /** @type {HTMLImageElement} */ ($('.film-still')),
    next = /** @type {HTMLImageElement} */ ($('.film-next')),
    svg = /** @type {SVGSVGElement} */ (/** @type {unknown} */ ($('.film-spots'))),
    tags = $('.film-tags'),
    choices = $('.film-choices'),
    title = $('.film-title'),
    back = /** @type {HTMLButtonElement} */ ($('.film-back')),
    play = /** @type {HTMLButtonElement} */ ($('.film-play')),
    note = $('.film-note');

  /** @type {'wide' | 'tall'} */
  let fmt = formatFor(innerWidth, innerHeight);
  let scene = tour.start;
  /** @type {string[]} where the visitor came from, for Back */
  let trail = [];
  let busy = false; // a clip is playing
  let auto = false;
  let runId = 0; // bumps to cancel an automatic tour in progress
  /** @type {HTMLElement | null} */
  let opener = null;

  const stillUrl = (/** @type {string} */ id) => `${MEDIA}${id}-${fmt}.webp`;
  const clipUrl = (/** @type {string} */ a, /** @type {string} */ b) => `${MEDIA}${clipName(a, b, fmt)}.mp4`;
  /** @type {Map<string, HTMLVideoElement>} */
  const clips = new Map();
  /** a clip, loading ahead in its own hidden <video> */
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
  const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));

  function render() {
    const s = /** @type {Scene} */ (SCENES.get(scene));
    frame.dataset.fmt = fmt;
    if (!still.src.endsWith(stillUrl(scene))) still.src = stillUrl(scene);
    title.textContent = t(s.title);
    note.textContent = t(tour.note);
    back.hidden = !trail.length;
    for (const b of el.querySelectorAll('.film-t[data-k]'))
      b.textContent = ui(/** @type {HTMLElement} */ (b).dataset.k ?? '');
    play.querySelector('.film-t').textContent = ui(auto ? 'stop' : 'play');
    play.setAttribute('aria-pressed', String(auto));
    // the picks: the outline on the photograph, a label beside it, and the same as a button row (keyboard, screen
    // readers, and a thumb on a small phone)
    const [W, H] = fmt === 'wide' ? [1920, 1080] : [1080, 1920];
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.innerHTML = '';
    tags.innerHTML = '';
    choices.innerHTML = '';
    for (const p of s.spots ?? []) {
      const poly = OUTLINES[scene]?.[fmt]?.[p.id];
      const pick = () => choose(p);
      if (poly) {
        const g = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
        g.setAttribute('points', poly.map(([x, y]) => `${(x * W).toFixed(1)},${(y * H).toFixed(1)}`).join(' '));
        g.setAttribute('class', 'film-spot');
        g.setAttribute('pathLength', '1');
        g.dataset.spot = p.id;
        g.addEventListener('click', pick);
        g.addEventListener('pointerenter', () => light(p.id, true));
        g.addEventListener('pointerleave', () => light(p.id, false));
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
        tag.addEventListener('pointerenter', () => light(p.id, true));
        tag.addEventListener('pointerleave', () => light(p.id, false));
        tags.append(tag);
      }
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'film-choice' + (p.store ? ' film-choice--open' : '');
      b.dataset.spot = p.id;
      b.textContent = t(p.label);
      b.addEventListener('click', pick);
      b.addEventListener('focus', () => light(p.id, true));
      b.addEventListener('blur', () => light(p.id, false));
      b.addEventListener('pointerenter', () => light(p.id, true));
      b.addEventListener('pointerleave', () => light(p.id, false));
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
    // the next scenes' clips load while the visitor looks
    for (const p of s.spots ?? []) if (p.to) prep(scene, p.to);
    if (trail.length) prep(scene, trail[trail.length - 1]);
  }

  /** a label that would run off the screen moves to the other side of its outline; one that still does not fit, or
   * sits under the title or the buttons, goes to the button row instead */
  function fit() {
    const all = /** @type {HTMLElement[]} */ ([...tags.querySelectorAll('.film-tag')]);
    const chip = (/** @type {HTMLElement} */ tag) =>
      /** @type {HTMLElement | null} */ (choices.querySelector(`[data-spot="${tag.dataset.spot}"]`));
    const off = (/** @type {HTMLElement} */ tag) => {
      const r = tag.getBoundingClientRect();
      return r.left < 8 || r.right > innerWidth - 8 || r.top < 70 || r.bottom > innerHeight - 8;
    };
    const hits = (/** @type {HTMLElement} */ tag, /** @type {HTMLElement} */ e) => {
      const r = tag.getBoundingClientRect(),
        q = e.getBoundingClientRect();
      return q.width > 0 && r.left < q.right && r.right > q.left && r.top < q.bottom + 6 && r.bottom > q.top - 6;
    };
    // without its label the pick is still a dot on the photograph, unless the dot is off it too
    const show = (/** @type {HTMLElement} */ tag, /** @type {boolean} */ on) => {
      tag.classList.toggle('is-dot', !on);
      tag.hidden = !on && off(tag);
      tag.tabIndex = on ? 0 : -1;
      const b = chip(tag);
      if (b) b.hidden = on;
    };
    for (const tag of all) {
      tag.hidden = false;
      tag.classList.remove('is-dot');
      show(tag, true);
      if (!off(tag)) continue;
      tag.classList.toggle('film-tag--left');
      tag.classList.toggle('film-tag--right');
      if (off(tag)) show(tag, false);
    }
    // the button row grows upward as picks join it, so look twice
    for (let k = 0; k < 2; k++)
      for (const tag of all)
        if (!tag.classList.contains('is-dot') && [title, choices, note].some((e) => hits(tag, e))) show(tag, false);
  }

  /** light up one pick's outline and label */
  function light(/** @type {string} */ id, /** @type {boolean} */ on) {
    for (const n of el.querySelectorAll(`[data-spot="${id}"]`)) n.classList.toggle('is-lit', on);
  }

  /** play the flight from the current scene to `to` (one clip), then show `to` */
  async function fly(/** @type {string} */ to) {
    const from = scene;
    busy = true;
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
          // a stalled download does not hold the visitor: the photograph takes over
          setTimeout(r, (v.duration || 6) * 1000 + 4000);
        });
        played = true;
      } catch {}
    }
    try {
      await next.decode();
    } catch {}
    if (!played) {
      // no clip (reduced motion, or it did not load): a soft cross-fade to the next photograph instead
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
    el.classList.remove('is-flying');
    busy = false;
    render();
    history.replaceState(null, '', `#film=${scene}`);
  }

  /** go to a scene by the shortest chain of clips */
  async function go(/** @type {string} */ to, push = true) {
    const path = route(tour.clips, scene, to);
    if (!path || busy) return;
    if (push) trail.push(scene);
    for (const s of path.slice(1)) await fly(s);
  }

  function choose(/** @type {Spot} */ p) {
    if (busy) return;
    if (auto) stopAuto();
    if (p.to) go(p.to);
    else if (p.store) openStore(p.store);
  }

  /** close the tour and open a home type or facility on the 3D map (the map reads #store=…) */
  function openStore(/** @type {string} */ slug) {
    close(false);
    location.hash = `#store=${slug}`;
  }

  async function runAuto() {
    const id = ++runId;
    auto = true;
    el.classList.add('is-auto');
    render();
    const steps = reel(tour.clips, tour.start);
    if (scene !== tour.start) {
      trail = [];
      await go(tour.start, false);
    }
    trail = [];
    render();
    await sleep(HOLD);
    for (let i = 1; i < steps.length && id === runId; i++) {
      // the pick that leads on is lit on the photograph first, as a visitor's choice would be
      const spot = SCENES.get(scene)?.spots?.find((p) => p.to === steps[i]);
      if (spot) light(spot.id, true);
      await sleep(MARK);
      if (id !== runId) return;
      if (steps[i] === trail[trail.length - 1]) {
        trail.pop();
        await go(steps[i], false);
      } else await go(steps[i]);
      await sleep(HOLD);
    }
    if (id !== runId) return;
    // the end, for a recording to stop on
    el.dataset.done = '1';
    stopAuto();
  }
  function stopAuto() {
    runId++;
    auto = false;
    el.classList.remove('is-auto');
    render();
  }

  function open(/** @type {{ scene: string | null, auto: boolean }} */ want) {
    if (el.hidden) {
      opener = /** @type {HTMLElement | null} */ (document.activeElement);
      held = held ?? [];
      el.hidden = false;
      document.body.classList.add('film-open');
    }
    fmt = formatFor(innerWidth, innerHeight);
    trail = [];
    scene = want.scene && SCENES.has(want.scene) ? want.scene : tour.start;
    if (scene !== tour.start) trail = (route(tour.clips, tour.start, scene) ?? []).slice(0, -1);
    delete el.dataset.done;
    render();
    history.replaceState(null, '', want.auto ? '#film=auto' : `#film=${scene}`);
    if (want.auto) runAuto();
    else /** @type {HTMLElement | null} */ (choices.querySelector('button') ?? play).focus({ preventScroll: true });
  }

  function close(restoreFocus = true) {
    if (el.hidden) return;
    runId++;
    auto = false;
    el.classList.remove('is-auto', 'is-flying');
    busy = false;
    for (const v of clips.values()) v.pause();
    el.hidden = true;
    document.body.classList.remove('film-open');
    history.replaceState(null, '', location.pathname + location.search);
    resume();
    if (restoreFocus) opener?.focus({ preventScroll: true });
  }

  back.addEventListener('click', () => {
    if (busy || !trail.length) return;
    if (auto) stopAuto();
    go(/** @type {string} */ (trail.pop()), false);
  });
  play.addEventListener('click', () => (auto ? stopAuto() : runAuto()));
  $('.film-x').addEventListener('click', () => close());
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') close();
    // focus stays inside the tour
    if (e.key === 'Tab') {
      const f = [...el.querySelectorAll('button:not([hidden]):not([tabindex="-1"])')].filter(
        (b) => /** @type {HTMLElement} */ (b).offsetParent,
      );
      const first = /** @type {HTMLElement} */ (f[0]),
        last = /** @type {HTMLElement} */ (f[f.length - 1]);
      if (e.shiftKey && document.activeElement === first) (e.preventDefault(), last.focus());
      else if (!e.shiftKey && document.activeElement === last) (e.preventDefault(), first.focus());
    }
  });
  // turning the phone swaps to the other picture format
  addEventListener('resize', () => {
    const f = formatFor(innerWidth, innerHeight);
    if (f === fmt || el.hidden || busy) return;
    fmt = f;
    render();
  });
  addEventListener('resize', () => el.hidden || fit());
  // the page language can change while the tour is open
  new MutationObserver(() => {
    entry.querySelector('span').textContent = t(tour.label);
    if (!el.hidden && !busy) render();
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });

  // ---- the way in: a chip first in the Explore row, and #film addresses ----
  const entry = document.createElement('button');
  entry.type = 'button';
  entry.className = 'chip film-entry';
  entry.innerHTML = '<i aria-hidden="true"></i><span></span>';
  entry.querySelector('span').textContent = t(tour.label);
  entry.addEventListener('click', () => open({ scene: null, auto: false }));
  const row = document.querySelector('[data-pane="go"] .hrow');
  row?.insertBefore(entry, row.firstChild);
  const fromHash = () => {
    const f = readFilm(location.hash);
    if (f) open(f);
  };
  addEventListener('hashchange', fromHash);
  fromHash();
}
