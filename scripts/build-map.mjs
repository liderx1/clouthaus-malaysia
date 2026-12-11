// Bundles src/map/*.js into public/map/map.js (three.js stays external, loaded through the page's import map).
// `--watch` rebuilds on every save while working on the map.
import fs from 'node:fs';
import { build, context, transform } from 'esbuild';

// raised from 120 KB when the EZ-Tree generator (~22 KB) came in for the trees near the camera
const BUDGET_KB = 140;

// what this site uses, from site.config.json: the rest of the engine is left out of the download
const SITE = JSON.parse(fs.readFileSync('site.config.json', 'utf8'));
const has = (/** @type {string} */ l) => String(SITE.locales.includes(l));
const options = {
  entryPoints: ['src/map/index.js'],
  bundle: true,
  format: 'esm',
  target: 'es2022',
  external: ['three', 'three/*'],
  outfile: 'public/map/map.js',
  minify: true,
  sourcemap: true,
  legalComments: 'none',
  logLevel: 'warning',
  define: {
    __TOWER__: String(SITE.main?.style === 'tower'),
    __LANG_zh__: has('zh'),
    __LANG_ms__: has('ms'),
    __LANG_zhTW__: has('zh-TW'),
  },
  plugins: [
    {
      name: 'slim',
      setup(b) {
        // indentation and end-of-line comments inside multi-line strings (shaders, HTML) are not minified by esbuild;
        // they mean nothing there either
        b.onLoad({ filter: /src[\\/]map[\\/].*\.js$/ }, (a) =>
          /[\\/]vendor[\\/]/.test(a.path)
            ? undefined
            : {
                contents: fs
                  .readFileSync(a.path, 'utf8')
                  .replace(/\n[ \t]+/g, '\n')
                  .replace(/([;{}),])[ \t]+\/\/[^\n]*/g, '$1')
                  // whole-line comments too (outside strings esbuild drops them anyway; inside a shader they are text)
                  .replace(/\n\/\/[^\n]*/g, ''),
                loader: 'js',
              },
        );
        // the map reads site.config.json, but not its SEO defaults, test settings or the film tour (src/tour has its own
        // script): keep those out of the download
        b.onLoad({ filter: /site\.config\.json$/ }, (a) => {
          const c = JSON.parse(fs.readFileSync(a.path, 'utf8'));
          for (const k of ['seo', 'test', '$schema', 'tour']) delete c[k];
          // labels for the CMS only
          for (const f of c.floors ?? []) delete f.admin;
          if (c.drive) delete c.drive.starts;
          return { contents: JSON.stringify(c), loader: 'json' };
        });
      },
    },
  ],
};
// the background music is its own small script, loaded after the map (src/music)
const music = {
  entryPoints: ['src/music/music.js'],
  bundle: true,
  format: 'esm',
  target: 'es2022',
  outfile: 'public/map/music.js',
  minify: true,
  legalComments: 'none',
  logLevel: 'warning',
};
// the 3D floor plate of the typical floor, loaded the first time a unit type is opened (src/plate); three.js comes
// from the page's import map
const plate = {
  ...music,
  entryPoints: ['src/plate/plate.js'],
  outfile: 'public/map/plate.js',
  external: ['three', 'three/*'],
};
// the photo views, their own script (src/tour): of site.config.json they take the tour's words and choices, and the
// cameras of the views outside the building, where the map's own camera stands under the photograph (the sets and the
// cameras inside are for scripts/tour/capture.mjs only); the stylesheet comes inside it
const tour = {
  ...music,
  entryPoints: ['src/tour/tour.js'],
  outfile: 'public/map/tour.js',
  plugins: [
    {
      name: 'tour',
      setup(b) {
        b.onLoad({ filter: /site\.config\.json$/ }, (a) => {
          const t = JSON.parse(fs.readFileSync(a.path, 'utf8')).tour;
          const tourOnly = t && {
            label: t.label,
            note: t.note,
            start: t.start,
            intro: t.intro,
            day: t.day,
            plate: JSON.parse(fs.readFileSync(a.path, 'utf8')).plate?.data,
            clips: t.clips.map((/** @type {{from: string, to: string, video?: boolean}} */ c) => ({
              from: c.from,
              to: c.to,
              video: c.video,
            })),
            scenes: t.scenes.map((/** @type {any} */ s) => ({
              id: s.id,
              title: s.title,
              titleDay: s.titleDay,
              eyebrow: s.eyebrow,
              unit: s.unit,
              room: s.room,
              cut: s.cutaway != null && !s.inside,
              store: s.store,
              hideMain: s.hideMain,
              card: s.card,
              turn: s.turn && { mode: s.turn.mode, deg: s.turn.deg },
              ...(s.hideMain
                ? {}
                : Object.fromEntries(
                    ['wide', 'tall'].filter((k) => s[k]).map((k) => [k, { p: s[k].p, t: s[k].t, fov: s[k].fov }]),
                  )),
              spots: s.spots?.map((/** @type {any} */ p) => ({
                id: p.id,
                to: p.to,
                store: p.store,
                label: p.label,
                side: p.side,
                at: p.at,
                floor: p.floor,
                card: p.card,
                unit: p.unit,
              })),
            })),
          };
          return { contents: JSON.stringify({ tour: tourOnly }), loader: 'json' };
        });
        b.onLoad({ filter: /\.css$/ }, async (a) => ({
          contents: (await transform(fs.readFileSync(a.path, 'utf8'), { loader: 'css', minify: true })).code,
          loader: 'text',
        }));
      },
    },
  ],
};
if (process.argv.includes('--capture')) {
  // the map with the film-camera hooks on top (src/capture), for scripts/tour/capture.mjs: never part of the site
  await build({ ...options, entryPoints: ['src/capture/entry.js'], outfile: '.capture/map.js', sourcemap: false });
  console.log('map: bundled .capture/map.js (capture build, not for the site)');
} else if (process.argv.includes('--watch')) {
  await (await context(options)).watch();
  await (await context(music)).watch();
  await (await context(plate)).watch();
  await (await context(tour)).watch();
  console.log('map: watching src/map');
} else {
  await build(options);
  await build(music);
  await build(plate);
  await build(tour);
  // performance budget: the map script is downloaded before anything shows, so keep it small
  const kb = fs.statSync(options.outfile).size / 1024;
  if (kb > BUDGET_KB) throw new Error(`map.js is ${kb.toFixed(0)} KB, over the ${BUDGET_KB} KB budget`);
  console.log(`map: bundled public/map/map.js (${kb.toFixed(0)} KB of ${BUDGET_KB} KB budget)`);
}
