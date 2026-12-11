// The photoreal tour: the page a visitor lands on. Everything on it is a photograph or a clip made from the 3D model
// (scripts/tour/capture.mjs films the 3D; an image model keeps every line of a frame and only adds materials and light;
// a video model follows the 3D camera from one photograph to the next), so the grey model is never what is seen.
// - It opens above the city and flies in to the building.
// - A drag turns the view: round the building outside, round the room inside. The turn is a photoreal clip made from
//   an even 3D camera turn, cut into frames (public/tour/<scene>-turn-<fmt>-<sheet>.webp) and scrubbed by the hand.
// - One thing to choose: a home on the typical floor, the tower cut open above it. Each home is painted on the photo
//   from the 3D (its outline, src/tour/spots.json), with its facts from the developer's plan (public/map/plate.json);
//   the pick flies into it and the visitor stands inside the one they chose, looking at its own view.
// - Inside, the home is shown room by room (living, kitchen, bedroom, bathroom), each its own photograph from its own
//   3D camera (scripts/tour/rooms.mjs), the view out of every window the one that side of the tower really has.
// A site can label every picture with a note (tour.note), e.g. an artist's impression. The method: docs/tour.md.
// `#view` opens the first view, `#view=<scene>` a view, `#view=auto` plays them all for a screen recording.
// Bundled on its own into public/map/tour.js (scripts/build-map.mjs).
import SITE from '../../site.config.json';
import SPOTS from './spots.json';
import CSS from './tour.css';
import {
  anchor,
  cell,
  centre,
  clipName,
  coverFov,
  formatFor,
  readView,
  reel,
  route,
  scrub,
  TURN,
} from '../map/core/tour.js';

/** @typedef {{ [lang: string]: string }} Text */
/** @typedef {{ subtitle?: Text, title: Text, desc?: Text }} Card */
/** @typedef {{ id: string, to?: string, store?: string, label?: Text, floor?: string, card?: Card, side?: 'left' | 'right', at?: number, unit?: number }} Spot */
/** @typedef {{ p: number[] | { on: number[] }, t: number[], fov: number }} Cam */
/** @typedef {{ mode?: 'orbit' | 'look', deg: number }} Turn */
/** @typedef {{ id: string, title?: Text, titleDay?: Text, eyebrow?: Text, store?: string, hideMain?: boolean, cut?: boolean, unit?: number, room?: string, spots?: Spot[], card?: Card, turn?: Turn, wide: Cam, tall?: Cam }} Scene */
/** @typedef {{ label: Text, note?: Text, start: string, intro?: string, day?: boolean, plate?: string, scenes: Scene[], clips: { from: string, to: string, video?: boolean }[] }} Tour */
/** @typedef {{ sqft: number, m2: number, bed: number, bath: number, homes: number, levels: string, side: Text, plan?: string }} HomeType */
/** @typedef {{ S: any, camera: any, controls: any }} Map3D */

const TOUR = /** @type {Tour | undefined} */ (/** @type {any} */ (SITE).tour);
const OUTLINES = /** @type {Record<string, Record<string, Record<string, [number, number][]>>>} */ (
  /** @type {unknown} */ (SPOTS)
);
const MEDIA = '/tour/';
const HOLD = 3200; // ms on each photograph in the automatic run
const MARK = 1400; // ms the next pick is lit before its clip plays
const UI = /** @type {Record<string, Record<string, string>>} */ ({
  en: {
    back: 'Back',
    open: 'See it on the 3D map',
    rooms: 'Rooms',
    overview: 'Overview',
    turn: 'Drag to look around',
    close: 'Close',
    yours: 'Your home',
    choose: 'Tap a home on the floor',
    enter: 'Step inside',
    inside: 'Inside {t}',
    plan: 'Floor plan',
    another: 'Pick another home',
    bed: 'bed',
    bath: 'bath',
    sqft: 'sq ft',
    homes: 'homes',
    levels: 'Levels',
    unit: 'Unit',
  },
  zh: {
    back: '返回',
    open: '在 3D 地图中查看',
    rooms: '房间',
    overview: '总览',
    turn: '拖动环顾四周',
    close: '关闭',
    yours: '你的家',
    choose: '在楼层上点选一户',
    enter: '走进去',
    inside: '走进 {t}',
    plan: '平面图',
    another: '换一户',
    bed: '房',
    bath: '浴',
    sqft: '平方英尺',
    homes: '户',
    levels: '楼层',
    unit: '单位',
  },
  'zh-TW': {
    back: '返回',
    open: '在 3D 地圖中查看',
    rooms: '房間',
    overview: '總覽',
    turn: '拖曳環顧四周',
    close: '關閉',
    yours: '你的家',
    choose: '在樓層上點選一戶',
    enter: '走進去',
    inside: '走進 {t}',
    plan: '平面圖',
    another: '換一戶',
    bed: '房',
    bath: '衛',
    sqft: '平方英尺',
    homes: '戶',
    levels: '樓層',
    unit: '單位',
  },
  ms: {
    back: 'Kembali',
    open: 'Lihat pada peta 3D',
    rooms: 'Bilik',
    overview: 'Gambaran',
    turn: 'Seret untuk melihat sekeliling',
    close: 'Tutup',
    yours: 'Rumah anda',
    choose: 'Pilih satu rumah di tingkat ini',
    enter: 'Masuk',
    inside: 'Di dalam {t}',
    plan: 'Pelan lantai',
    another: 'Pilih rumah lain',
    bed: 'bilik',
    bath: 'bilik air',
    sqft: 'kaki persegi',
    homes: 'unit',
    levels: 'Tingkat',
    unit: 'Unit',
  },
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

  // ---- the 3D map rests under the tour: its animation frames wait until it is shown again ----
  const raf = window.requestAnimationFrame.bind(window);
  /** @type {FrameRequestCallback[] | null} */
  let held = null;
  window.requestAnimationFrame = (cb) => (held ? (held.push(cb), 0) : raf(cb));
  const rest = () => {
    if (!held) held = [];
  };
  const resume = () => {
    if (!held) return;
    const q = held;
    held = null;
    for (const cb of q) raf(cb);
    // the map's frame-rate watch skips the gap, as after a hidden tab
    document.dispatchEvent(new Event('visibilitychange'));
  };

  // ---- the page ----
  const el = document.createElement('div');
  el.className = 'film';
  el.innerHTML = `
    <div class="film-frame">
      <img class="film-still" alt="" decoding="async">
      <img class="film-still film-next" alt="" decoding="async">
      <canvas class="film-turn" aria-hidden="true"></canvas>
      <svg class="film-spots" preserveAspectRatio="none" aria-hidden="true"></svg>
      <div class="film-tags"></div>
    </div>
    <div class="film-cap">
      <button class="film-btn film-back" type="button"><span aria-hidden="true">‹</span><span class="film-t" data-k="back"></span></button>
      <p class="film-eyebrow"></p>
      <h1 class="film-title" aria-live="polite"></h1>
      <p class="film-note"></p>
      <p class="film-hint"><i aria-hidden="true"></i><span></span></p>
    </div>
    <div class="film-tip" hidden><b></b><span></span><small></small></div>
    <nav class="film-rooms" hidden></nav>
    <div class="film-pick" hidden>
      <i class="film-pick-n" aria-hidden="true">1</i>
      <p><small></small><b></b></p>
      <button class="film-pick-go" type="button"></button>
      <button class="film-pick-plan" type="button"></button>
    </div>
    <div class="film-plan" hidden role="dialog" aria-modal="true">
      <img alt="" decoding="async">
      <button class="film-plan-x" type="button"><span aria-hidden="true">×</span><span class="sr film-t" data-k="close"></span></button>
    </div>
    <section class="film-card" hidden>
      <button class="film-card-x" type="button"><span aria-hidden="true">×</span><span class="sr film-t" data-k="close"></span></button>
      <p class="film-card-sub"></p>
      <h2 class="film-card-title"></h2>
      <p class="film-card-desc"></p>
      <button class="film-choice film-choice--open film-card-go" type="button"></button>
    </section>`;
  document.body.append(el);
  const $ = (/** @type {string} */ s) => /** @type {HTMLElement} */ (el.querySelector(s));
  const frame = $('.film-frame'),
    still = /** @type {HTMLImageElement} */ ($('.film-still')),
    next = /** @type {HTMLImageElement} */ ($('.film-next')),
    canvas = /** @type {HTMLCanvasElement} */ ($('.film-turn')),
    svg = /** @type {SVGSVGElement} */ (/** @type {unknown} */ ($('.film-spots'))),
    tags = $('.film-tags'),
    title = $('.film-title'),
    back = /** @type {HTMLButtonElement} */ ($('.film-back')),
    note = $('.film-note'),
    hint = $('.film-hint'),
    eyebrow = $('.film-eyebrow'),
    tip = $('.film-tip'),
    pill = $('.film-pick'),
    roomsNav = $('.film-rooms'),
    plan = $('.film-plan'),
    card = $('.film-card');

  /** @type {'wide' | 'tall'} */
  let fmt = formatFor(innerWidth, innerHeight);
  let scene = tour.start;
  let shown = false; // the tour is on screen
  let busy = false; // a clip is playing
  let auto = false;
  let runId = 0;
  let turned = 0; // the frame of the turn on screen, 0 = the photograph

  /** the picture set that matches the page's light: day pictures by day when there are any, else dusk */
  const set = () => (tour.day && !document.body.classList.contains('is-night') ? '-day' : '');
  const stillUrl = (/** @type {string} */ id) => `${MEDIA}${id}-${fmt}${set()}.webp`;
  const clipUrl = (/** @type {string} */ a, /** @type {string} */ b) => `${MEDIA}${clipName(a, b, fmt)}${set()}.mp4`;
  const sheetUrl = (/** @type {string} */ id, /** @type {number} */ k) => `${MEDIA}${id}-turn-${fmt}${set()}-${k}.webp`;
  const inside = (/** @type {string} */ id) => !!SCENES.get(id)?.hideMain || !!SCENES.get(id)?.cut;
  /** is there a video for the clip from a to b (either way): until it is made, the page zooms in and dissolves */
  const hasVideo = (/** @type {string} */ a, /** @type {string} */ b) =>
    tour.clips.some((c) => ((c.from === a && c.to === b) || (c.from === b && c.to === a)) && c.video !== false);

  // ---- the homes: their facts from the developer's plan of the typical floor ----
  /** @type {{ units: { unit: number, types: string[] }[], types: Record<string, HomeType>, names?: Record<string, string[]> } | null} */
  let PLATE = null;
  const plateReady = tour.plate
    ? fetch(tour.plate)
        .then((r) => r.json())
        .then((d) => (PLATE = d))
        .catch(() => null)
    : Promise.resolve(null);
  /** the Chinese the plan has is simplified: traditional pages fall back to it rather than to English */
  const tr = (/** @type {any} */ x) => (x ? (x[lang()] ?? (lang() === 'zh-TW' ? x.zh : null) ?? x.en ?? '') : '');
  const home = (/** @type {number | undefined} */ n) => {
    const u = PLATE?.units.find((x) => x.unit === n);
    const ty = u && PLATE?.types[u.types[0]];
    if (!u || !ty) return null;
    const zh = lang().startsWith('zh');
    const name = u.types.map((x, i) => (i ? x.replace(/^Type /, '') : x)).join(' / ');
    const sqft = ty.sqft.toLocaleString('en');
    const facts = zh
      ? `${ty.bed} ${ui('bed')} ${ty.bath} ${ui('bath')} · ${sqft} ${ui('sqft')}`
      : `${ty.bed} ${ui('bed')} · ${ty.bath} ${ui('bath')} · ${sqft} ${ui('sqft')}`;
    return {
      n,
      name,
      letter: u.types.map((x) => x.replace(/^Type /, '')).join('/'),
      facts,
      side: tr(ty.side),
      where: `${ui('unit')} ${n} · ${ui('levels')} ${ty.levels}`,
      plan: ty.plan,
    };
  };
  // ---- a home's rooms: the scenes of one unit, in the order the config lists them ----
  const roomsOf = (/** @type {number} */ n) => tour.scenes.filter((x) => x.unit === n);
  const roomName = (/** @type {string | undefined} */ k) => {
    const nm = PLATE?.names?.[k ?? 'living'];
    return nm ? (lang().startsWith('zh') ? nm[1] : nm[0]) : (k ?? '');
  };
  // ---- pictures fetched and decoded before they are needed, so a change of picture never waits ----
  /** @type {Map<string, HTMLImageElement>} */
  const warmed = new Map();
  const warm = (/** @type {string} */ url) => {
    let im = warmed.get(url);
    if (!im) {
      im = new Image();
      im.decoding = 'async';
      im.src = url;
      warmed.set(url, im);
      im.decode?.().catch(() => {});
    }
    return im;
  };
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
      frame.insertBefore(v, canvas);
      clips.set(url, v);
    }
    return v;
  };

  // ---- the turn: frames on sheets, loaded when a view with a turn is shown ----
  /** @type {Map<string, HTMLImageElement>} */
  const sheets = new Map();
  const sheet = (/** @type {string} */ url) => {
    let im = sheets.get(url);
    if (!im) {
      im = new Image();
      im.decoding = 'async';
      im.src = url;
      sheets.set(url, im);
    }
    return im;
  };
  const loadTurn = (/** @type {string} */ id) => {
    if (!SCENES.get(id)?.turn) return;
    for (let k = 0; k < TURN.frames / TURN.per; k++) sheet(sheetUrl(id, k));
  };
  /** show frame `i` of the view's turn (0 = the photograph and its picks) */
  function draw(/** @type {number} */ i) {
    const s = SCENES.get(scene);
    if (!s?.turn) i = 0;
    if (i > 0) {
      const { sheet: k, col, row } = cell(i);
      const im = sheet(sheetUrl(scene, k));
      if (!im.complete || !im.naturalWidth) return; // not loaded yet: the picture stays where it is
      const w = im.naturalWidth / TURN.cols,
        h = im.naturalHeight / (TURN.per / TURN.cols);
      if (canvas.width !== w || canvas.height !== h) ((canvas.width = w), (canvas.height = h));
      /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d')).drawImage(
        im,
        col * w,
        row * h,
        w,
        h,
        0,
        0,
        w,
        h,
      );
    }
    turned = i;
    el.classList.toggle('is-turned', i > 0);
  }
  /** back to the photograph, quickly, before a clip leaves from it */
  async function unturn() {
    while (turned > 0) {
      draw(Math.max(0, turned - 3));
      await new Promise((r) => raf(r));
    }
  }

  // ---- the 3D map's camera where the photograph was taken, so the map opens on the same view ----
  function aim(/** @type {string} */ id) {
    const m = map(),
      s = SCENES.get(id);
    if (!m || !s || s.hideMain) return;
    const c = s[fmt] ?? s.wide,
      p = /** @type {number[]} */ (c.p);
    m.S.fly = null;
    m.S.zoomTo = null;
    m.controls.autoRotate = false;
    const damp = m.controls.enableDamping;
    m.controls.enableDamping = false;
    m.controls.update();
    m.camera.position.set(p[0], p[2], -p[1]);
    m.controls.target.set(c.t[0], c.t[2], -c.t[1]);
    m.camera.fov = coverFov(c.fov, fmt === 'wide' ? 16 / 9 : 9 / 16, innerWidth / innerHeight);
    m.camera.updateProjectionMatrix();
    m.controls.update();
    m.controls.enableDamping = damp;
  }
  // the map's own field of view comes back once it is on screen
  const easeFov = () => {
    const m = map();
    if (m && !shown && Math.abs(m.camera.fov - 42) > 0.05 && !m.S.fly) {
      m.camera.fov += (42 - m.camera.fov) * 0.06;
      m.camera.updateProjectionMatrix();
    }
    raf(easeFov);
  };
  raf(easeFov);

  // ---- drawing a view ----
  function render() {
    const s = /** @type {Scene} */ (SCENES.get(scene));
    frame.dataset.fmt = fmt;
    if (!still.src.endsWith(stillUrl(scene))) still.src = stillUrl(scene);
    el.classList.toggle('is-room', !!s.hideMain);
    el.dataset.scene = scene;
    const h = s.unit != null ? home(s.unit) : null;
    const rooms = s.unit != null ? roomsOf(s.unit) : [];
    roomsNav.hidden = rooms.length < 2;
    roomsNav.innerHTML = '';
    roomsNav.setAttribute('aria-label', ui('rooms'));
    for (const r of rooms) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'film-rm';
      // a home's first view has no room of its own: it is the overview, so it never repeats the name of a room
      b.textContent = r.room ? roomName(r.room) : ui('overview');
      b.setAttribute('aria-current', String(r.id === scene));
      b.addEventListener('click', () => r.id !== scene && !busy && fly(r.id, false));
      roomsNav.append(b);
      warm(stillUrl(r.id));
    }
    if (h?.plan) warm(h.plan.replace(/^\//, ''));
    title.textContent = h ? ui('inside').replace('{t}', h.name) : t((set() && s.titleDay) || s.title);
    eyebrow.textContent = h ? `${h.where} · ${h.side}` : t(s.eyebrow);
    eyebrow.hidden = !eyebrow.textContent;
    note.textContent = tour.note ? t(tour.note) : '';
    note.hidden = !note.textContent;
    /** @type {HTMLElement} */ (hint.lastChild).textContent = s.turn ? ui('turn') : '';
    hint.hidden = !s.turn;
    back.hidden = scene === tour.start || scene === tour.intro;
    for (const b of el.querySelectorAll('.film-t[data-k]'))
      b.textContent = ui(/** @type {HTMLElement} */ (b).dataset.k ?? '');
    const [W, H] = fmt === 'wide' ? [1920, 1080] : [1080, 1920];
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.innerHTML = '';
    tags.innerHTML = '';
    for (const p of s.spots ?? []) {
      const poly = OUTLINES[scene]?.[fmt]?.[p.id];
      if (!poly) continue;
      const u = p.unit != null ? home(p.unit) : null;
      // a home is chosen first (its facts show), then stepped into; anything else goes at once
      const pick = () => (p.unit != null ? select(p) : choose(p));
      const g = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
      g.setAttribute('points', poly.map(([x, y]) => `${(x * W).toFixed(1)},${(y * H).toFixed(1)}`).join(' '));
      g.setAttribute('class', p.unit != null ? 'film-spot film-unit' : 'film-spot');
      g.setAttribute('pathLength', '1');
      g.dataset.spot = p.id;
      g.addEventListener('click', pick);
      hover(g, p.id);
      svg.append(g);
      const [x, y] = p.unit != null ? centre(poly) : anchor(poly, p.side, p.at);
      const tag = document.createElement('button');
      tag.type = 'button';
      tag.className = p.unit != null ? 'film-tag film-tag--c' : `film-tag film-tag--${p.side ?? 'right'}`;
      tag.dataset.spot = p.id;
      tag.style.left = `${x * 100}%`;
      tag.style.top = `${y * 100}%`;
      tag.innerHTML = '<i></i><span></span>';
      // a home shows its type letter; upright on a phone a floor shows its number only
      /** @type {HTMLElement} */ (tag.lastChild).textContent = u
        ? u.letter
        : fmt === 'tall' && p.floor
          ? p.floor
          : t(p.label);
      tag.setAttribute('aria-label', u ? `${u.name} · ${u.facts}` : t(p.label));
      tag.addEventListener('click', pick);
      hover(tag, p.id);
      tags.append(tag);
    }
    // inside, the room's own card
    if (s.card) openCard(s.card, s.store);
    else closeCard();
    sel = null;
    tip.hidden = true;
    pillFor(s);
    raf(fit);
    for (const p of s.spots ?? []) if (p.to && hasVideo(scene, p.to)) prep(scene, p.to);
    loadTurn(scene);
  }

  // ---- the choice: one home at a time, its facts beside it and in the pill below ----
  /** @type {Spot | null} */
  let sel = null;
  function select(/** @type {Spot} */ p) {
    if (busy) return;
    if (auto && !autoPick) stopAuto();
    if (sel?.id === p.id) return void choose(p); // the second tap steps inside
    if (p.to) warm(stillUrl(p.to));
    if (sel) light(sel.id, false);
    sel = p;
    el.querySelectorAll('.is-chosen').forEach((n) => n.classList.remove('is-chosen'));
    el.querySelectorAll(`[data-spot="${p.id}"]`).forEach((n) => n.classList.add('is-chosen'));
    showTip(p);
    pillFor(/** @type {Scene} */ (SCENES.get(scene)));
  }
  let autoPick = false;
  function showTip(/** @type {Spot | null} */ p) {
    const poly = p && OUTLINES[scene]?.[fmt]?.[p.id];
    const h = p?.unit != null ? home(p.unit) : null;
    if (!p || !poly || !h) return void (tip.hidden = true);
    /** @type {HTMLElement} */ (tip.children[0]).textContent = h.name;
    /** @type {HTMLElement} */ (tip.children[1]).textContent = h.facts;
    /** @type {HTMLElement} */ (tip.children[2]).textContent = h.side;
    const top = Math.min(...poly.map((q) => q[1]));
    const [x] = centre(poly);
    // the picture covers the screen: from picture fractions to the screen
    const r = still.getBoundingClientRect();
    const [W, H] = fmt === 'wide' ? [16, 9] : [9, 16];
    const k = Math.max(r.width / W, r.height / H);
    const ox = (r.width - W * k) / 2,
      oy = (r.height - H * k) / 2;
    tip.hidden = false;
    const tw = tip.offsetWidth;
    const px = Math.max(8 + tw / 2, Math.min(innerWidth - 8 - tw / 2, r.left + ox + x * W * k));
    tip.style.left = `${px}px`;
    tip.style.top = `${Math.max(8, r.top + oy + top * H * k - 10)}px`;
  }
  /** the pill at the foot: the home chosen (or how to choose), and the way in; inside, the plan and the way back */
  function pillFor(/** @type {Scene} */ s) {
    const units = (s.spots ?? []).some((p) => p.unit != null);
    const h = s.unit != null ? home(s.unit) : null;
    const [k, v] = /** @type {HTMLElement[]} */ ([...pill.querySelectorAll('p > *')]);
    const goB = /** @type {HTMLButtonElement} */ (pill.querySelector('.film-pick-go'));
    const planB = /** @type {HTMLButtonElement} */ (pill.querySelector('.film-pick-plan'));
    pill.hidden = !units && !h;
    if (units) {
      const c = sel?.unit != null ? home(sel.unit) : null;
      k.textContent = ui('yours');
      v.textContent = c ? `${c.name} · ${c.facts}` : ui('choose');
      goB.textContent = `${ui('enter')} ›`;
      goB.hidden = !c;
      planB.hidden = true;
      pill.classList.toggle('is-set', !!c);
    } else if (h) {
      k.textContent = h.name;
      v.textContent = h.facts;
      goB.textContent = `‹ ${ui('another')}`;
      goB.hidden = false;
      planB.textContent = ui('plan');
      planB.hidden = !h.plan;
      pill.classList.add('is-set');
    }
  }
  pill.querySelector('.film-pick-go')?.addEventListener('click', () => {
    const s = SCENES.get(scene);
    if (s?.unit != null) back.click();
    else if (sel) choose(sel);
  });
  pill.querySelector('.film-pick-plan')?.addEventListener('click', () => {
    const h = home(SCENES.get(scene)?.unit);
    if (!h?.plan) return;
    const im = /** @type {HTMLImageElement} */ (plan.querySelector('img'));
    im.src = warm(h.plan.replace(/^\//, '')).src; // next to the page, wherever it is served; fetched on the way in
    im.alt = `${ui('plan')} · ${h.name}`;
    plan.hidden = false;
  });
  plan.addEventListener('click', () => (plan.hidden = true));
  const hover = (/** @type {Element} */ n, /** @type {string} */ id) => {
    n.addEventListener('pointerenter', (e) => {
      light(id, true);
      const to = SCENES.get(scene)?.spots?.find((x) => x.id === id)?.to;
      if (to) warm(stillUrl(to));
      // a mouse shows a home's facts on the way past; a finger taps to choose
      const p = SCENES.get(scene)?.spots?.find((x) => x.id === id);
      if (/** @type {PointerEvent} */ (e).pointerType === 'mouse' && p?.unit != null) showTip(p);
    });
    n.addEventListener('pointerleave', () => {
      light(id, false);
      if (sel?.id !== id) showTip(sel);
    });
  };

  /** a label that would run off the screen or under a panel moves to the other side of its outline; one that still
   * does not fit becomes a dot */
  function fit() {
    // the rooms sit just above the pill, whatever its height (it wraps on a phone)
    if (!roomsNav.hidden && !pill.hidden) roomsNav.style.bottom = `${el.clientHeight - pill.offsetTop + 10}px`;
    const all = /** @type {HTMLElement[]} */ ([...tags.querySelectorAll('.film-tag')]);
    const panels = ['.top', '.film-cap', '.film-pick:not([hidden])', '.film-card:not([hidden])', '.film-rooms:not([hidden])']
      .map((q) => document.querySelector(q))
      .filter(Boolean);
    const off = (/** @type {HTMLElement} */ tag) => {
      const r = tag.getBoundingClientRect();
      if (r.left < 8 || r.right > innerWidth - 8 || r.top < 8 || r.bottom > innerHeight - 8) return true;
      return panels.some((e) => {
        const q = /** @type {Element} */ (e).getBoundingClientRect();
        return q.width > 0 && r.left < q.right && r.right > q.left && r.top < q.bottom + 4 && r.bottom > q.top - 4;
      });
    };
    for (const tag of all) {
      tag.hidden = false;
      tag.classList.remove('is-dot');
      if (!off(tag)) continue;
      tag.classList.toggle('film-tag--left');
      tag.classList.toggle('film-tag--right');
      if (!off(tag)) continue;
      tag.classList.add('is-dot');
      tag.tabIndex = -1;
      tag.hidden = off(tag);
    }
  }

  function light(/** @type {string} */ id, /** @type {boolean} */ on) {
    for (const n of el.querySelectorAll(`[data-spot="${id}"]`)) n.classList.toggle('is-lit', on);
  }

  // ---- the card: what is on a floor, in the site's own words ----
  /** @type {string | undefined} */
  let cardStore;
  function openCard(/** @type {Card} */ c, /** @type {string | undefined} */ store) {
    $('.film-card-sub').textContent = t(c.subtitle);
    $('.film-card-title').textContent = t(c.title);
    $('.film-card-desc').textContent = t(c.desc);
    const go = $('.film-card-go');
    go.textContent = ui('open');
    go.hidden = !store;
    cardStore = store;
    card.hidden = false;
    raf(fit);
  }
  function closeCard() {
    card.hidden = true;
    raf(fit);
  }
  $('.film-card-x').addEventListener('click', closeCard);
  $('.film-card-go').addEventListener('click', () => cardStore && openStore(cardStore));

  // ---- on and off ----
  /** the tour on screen, at a view */
  async function show(/** @type {string} */ id, mark = true) {
    scene = SCENES.has(id) ? id : tour.start;
    fmt = formatFor(innerWidth, innerHeight);
    draw(0);
    render();
    try {
      await still.decode();
    } catch {}
    shown = true;
    el.classList.add('is-on');
    document.body.classList.add('film-on');
    rest();
    if (mark) history.replaceState(null, '', auto ? '#view=auto' : `#view=${scene}`);
    raf(fit);
    document.fonts?.ready.then(() => shown && fit());
  }
  /** the live 3D map takes over, at the view the tour was on */
  function hide() {
    if (!shown) return;
    shown = false;
    runId++;
    auto = false;
    const out = inside(scene) ? route(tour.clips, scene, tour.start)?.find((s) => !inside(s)) : scene;
    if (out) aim(out);
    resume();
    el.classList.remove('is-on', 'is-flying');
    document.body.classList.remove('film-on');
    for (const v of clips.values()) v.pause();
    if (readView(location.hash)) history.replaceState(null, '', location.pathname + location.search);
  }

  /**
   * From the current view to `to`: its clip when there is one; otherwise one unbroken move, the picture drawing a little
   * toward the pick (`push`) while the next one, already decoded, comes in over it. Nothing waits half way.
   */
  async function fly(/** @type {string} */ to, push = true) {
    const from = scene;
    busy = true;
    await unturn();
    closeCard();
    tip.hidden = true;
    next.src = warm(stillUrl(to)).src;
    const video = hasVideo(from, to);
    const v = video ? prep(from, to) : null;
    try {
      await next.decode();
    } catch {}
    el.classList.add('is-flying');
    let played = false;
    if (v && !reduced.matches) {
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
    if (!played) {
      const spot = SCENES.get(from)?.spots?.find((p) => p.to === to);
      const at = spot && OUTLINES[from]?.[fmt]?.[spot.id];
      if (push && at && !reduced.matches) {
        const [cx, cy] = centre(at);
        still.style.transformOrigin = `${cx * 100}% ${cy * 100}%`;
        still.classList.add('is-push');
      }
      next.classList.add('is-on');
      await sleep(reduced.matches ? 320 : 1000);
    }
    scene = to;
    // the next picture becomes the picture, without a frame between: both hold still while they swap
    el.classList.add('is-swap');
    still.src = next.src;
    try {
      await still.decode();
    } catch {}
    still.classList.remove('is-push');
    still.style.transformOrigin = '';
    next.classList.remove('is-on');
    v?.classList.remove('is-on');
    v?.pause();
    void el.offsetWidth;
    el.classList.remove('is-swap', 'is-flying');
    busy = false;
    render();
    history.replaceState(null, '', auto ? '#view=auto' : `#view=${scene}`);
  }

  async function go(/** @type {string} */ to) {
    const path = route(tour.clips, scene, to);
    if (!path || busy) return;
    for (const s of path.slice(1)) await fly(s);
  }

  async function choose(/** @type {Spot} */ p) {
    if (busy) return;
    if (auto) stopAuto();
    if (p.to) return go(p.to);
    // a floor with no room to fly into: its card, seen from the building
    if (scene !== tour.start) await go(tour.start);
    if (p.card) openCard(p.card, p.store);
    else if (p.store) openStore(p.store);
  }

  /** a home type or facility on the 3D map (the map reads #store=…) */
  function openStore(/** @type {string} */ slug) {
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
      if (spot?.unit != null) {
        autoPick = true;
        select(spot);
        autoPick = false;
      } else if (spot) light(spot.id, true);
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

  // ---- the hand: a drag on the picture turns the view ----
  /** @type {{ x: number, from: number, id: number, moved: boolean } | null} */
  let drag = null;
  let swallow = false; // the click that ends a drag is not a pick
  frame.addEventListener('pointerdown', (e) => {
    if (scene === tour.intro) runId++; // the visitor is here first: no flight in by itself
    if (busy || !SCENES.get(scene)?.turn || e.button > 0) return;
    if (auto) stopAuto();
    drag = { x: e.clientX, from: turned, id: e.pointerId, moved: false };
  });
  addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x;
    if (!drag.moved && Math.abs(dx) < 6) return;
    if (!drag.moved) {
      drag.moved = true;
      frame.setPointerCapture?.(drag.id);
      el.classList.add('is-dragging');
    }
    // the picture follows the hand: drag to the left and the view turns to the right
    draw(
      scrub(drag.from, -dx, frame.getBoundingClientRect().width * 0.8, Math.sign(SCENES.get(scene)?.turn?.deg ?? 1)),
    );
  });
  const endDrag = () => {
    if (!drag) return;
    swallow = drag.moved;
    drag = null;
    el.classList.remove('is-dragging');
    setTimeout(() => (swallow = false), 0);
  };
  addEventListener('pointerup', endDrag);
  addEventListener('pointercancel', endDrag);
  el.addEventListener(
    'click',
    (e) => {
      if (swallow && frame.contains(/** @type {Node} */ (e.target))) (e.stopPropagation(), e.preventDefault());
    },
    { capture: true },
  );
  // the keyboard turns it too
  addEventListener('keydown', (e) => {
    if (!shown || busy) return;
    if (e.key === 'Escape') {
      if (!plan.hidden) plan.hidden = true;
      else if (!card.hidden && !inside(scene)) closeCard();
      else if (!back.hidden) back.click();
    }
    if (!SCENES.get(scene)?.turn || /input|textarea/i.test(/** @type {Element} */ (e.target).tagName)) return;
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (d) draw(Math.max(0, Math.min(TURN.frames - 1, turned + d * 4)));
  });

  back.addEventListener('click', () => {
    if (busy) return;
    if (auto) stopAuto();
    // from any room of a home, straight back to the floor
    if (SCENES.get(scene)?.unit != null) return void fly(tour.start, false);
    const out = route(tour.clips, scene, tour.start)?.[1];
    if (out) go(out);
  });

  addEventListener('resize', () => {
    if (!shown || busy) return;
    if (formatFor(innerWidth, innerHeight) !== fmt) return void show(scene, false);
    fit();
    showTip(sel);
  });
  // the homes' facts arrive after the page: draw the view again with them
  plateReady.then(() => shown && !busy && render());
  // the page language, and day / night: the pictures follow
  new MutationObserver(() => {
    /** @type {HTMLElement} */ (entry.querySelector('span')).textContent = t(tour.label);
    if (shown && !busy) render();
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
  let night = document.body.classList.contains('is-night');
  new MutationObserver(() => {
    const n = document.body.classList.contains('is-night');
    if (n === night) return;
    night = n;
    if (shown && !busy && tour.day) {
      const i = turned;
      render();
      draw(0);
      if (i) loadTurn(scene);
    }
  }).observe(document.body, { attributes: true, attributeFilter: ['class'] });

  // ---- the way back from the map: first in its Explore row ----
  const entry = document.createElement('button');
  entry.type = 'button';
  entry.className = 'chip film-entry';
  entry.innerHTML = '<i aria-hidden="true"></i><span></span>';
  /** @type {HTMLElement} */ (entry.querySelector('span')).textContent = t(tour.label);
  entry.addEventListener('click', () => !shown && show(tour.start));
  const row = document.querySelector('[data-pane="go"] .hrow');
  row?.insertBefore(entry, row.firstChild);

  // ---- the first view: above the city, then the flight in (unless an address asks for something else) ----
  const fromHash = () => {
    const f = readView(location.hash);
    if (!f) return;
    if (f.auto) runAuto();
    else show(f.scene ?? tour.start);
  };
  addEventListener('hashchange', fromHash);
  const arrive = async () => {
    if (!tour.intro || !SCENES.has(tour.intro)) return void show(tour.start, false);
    await show(tour.intro, false);
    const id = runId;
    await sleep(1800);
    // the visitor may have done something meanwhile
    if (id === runId && shown && scene === tour.intro && !busy) {
      await go(tour.start);
      history.replaceState(null, '', location.pathname + location.search);
    }
  };
  const ready = () => !!map() && !!document.querySelector('#preload.is-done');
  const begin = () => {
    if (readView(location.hash)) fromHash();
    else if (!TEST && !location.hash.replace(/^#/, '')) arrive();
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
