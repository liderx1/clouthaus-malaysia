# The photoreal tour

The page a visitor lands on is a photoreal tour of the building, made from its 3D model, following Omnya Lab's
"3D AI Mastery" method (and their house-tour reel): the 3D model in real metres fixes every camera, every move and
every outline, and AI only adds materials and light. The grey model is never what the visitor sees.

- It opens above the city and flies in to the tower, then to a typical floor with the tower above it lifted away.
- The visitor is given one thing to choose: their home. Every home on the floor is painted on the photograph from
  the 3D model (its outline is the unit's own polygon on the developer's floor plan) with its type letter.
- Tapping a home names it (type, bedrooms, bathrooms, size, which side it faces) and the pill offers _Step inside_.
- Inside, the visitor stands in that home's living room looking out of its own windows, at its own view. The pill
  has the facts, the floor plan, and _Pick another home_.
- _Map & directions_ hands over to the live 3D map at the same view; the map's Explore row has the way back.

Every picture is an artist's impression. A site can say so on screen with `tour.note` (示意); CloutHaus leaves it out at the client's request. None of it shows
real interiors or finished works. The cards only repeat facts from the site's content (`seed/content/features.json`).

## What is where

| Part                          | File                                                                                |
| ----------------------------- | ----------------------------------------------------------------------------------- |
| Scenes, cameras, picks, clips | `site.config.json` → `tour` (schema: `site.config.schema.json`)                     |
| Player (in the site)          | `src/tour/tour.js`, `src/tour/tour.css` → `public/map/tour.js`                      |
| Player logic (tested)         | `src/map/core/tour.js`, `tests/unit/tour.test.mjs`                                  |
| Pick outlines                 | `src/tour/spots.json` (written by the capture script)                               |
| Typical floor (plan data)     | `public/map/plate.json` (units, rooms, walls, types; `plate.data` in the config)    |
| Typical floor in 3D           | `src/capture/cutaway.js` (slab, walls, furniture boxes, glass; capture only)        |
| Capture hooks (not shipped)   | `src/capture/` → `.capture/map.js`                                                  |
| Capture script                | `scripts/tour/capture.mjs`, outline tracing in `scripts/tour/outline.mjs`           |
| Reel for social posts         | `scripts/tour/reel.mjs` → `.capture/reel-<wide\|tall>-<lang>.mp4`                   |
| Media                         | `public/tour/<scene>-<wide\|tall>.webp`, `public/tour/<from>-<to>-<wide\|tall>.mp4` |
| Turn frames                   | `public/tour/<scene>-turn-<wide\|tall>-<0..3>.webp` (48 frames, 12 to a sheet)      |

`wide` is 16:9 for screens held sideways, `tall` is 9:16 for phones. The player picks one by the screen's shape.

## Making it

### 1. Clean 3D frames at fixed cameras

```bash
node scripts/build-map.mjs --capture
```

```bash
node scripts/tour/capture.mjs
```

The site must be running (`BASE_URL`, default `http://localhost:3000`) and Chrome found (`CHROME=/path/to/chrome`).
This writes `.capture/frames/<scene>-<wide|tall>.png` with no interface on them, and `src/tour/spots.json`.

For each pick, the 3D map draws a mask: the scene in black, then the main building's slice between the pick's two
heights in white, depth-tested. A nearer tower that hides part of the slice therefore cuts it out of the outline.
`outline.mjs` traces the biggest patch and keeps a few corners.

`--only=tower,pool` and `--size=960x540` give a quick look. `--shots=file.json` tries cameras without touching the
config. `--spots` redoes only the outlines.

A scene with `cutaway: <level>` builds the typical floor from `plate.json` at that level and cuts the tower off
above it, so the camera looks down into every home. Each unit's floor is its own part, so its outline in
`spots.json` is the unit's polygon projected, not traced. With `inside: true` and `hideMain` the same floor is
built full height, with ceilings, and the camera stands in that unit's living room (`unit`).

A scene inside the building (`hideMain`) gets a `set` of plain boxes on the building's plan. They show the image model
what stands where (deck, pool, sofas, walls). Give them their real sizes and use colours that say what they are.

### 2. One photograph per frame

For each frame, give the image model two images: image 1 is the clean 3D frame, image 2 is a real photograph of the
subject (the developer's own images). Use this prompt:

> Turn image 1 into an ultra-realistic photograph. Keep exactly the camera angle, framing and composition of image 1
> and every part where it is. Take materials, colours and light from image 2, a real photo of [the subject]. No text,
> no logos, no watermark. Do not change the composition.

Always start again from the 3D frame, never from an earlier result. Check each result against its frame: lay one
over the other, and make sure the outlines in `spots.json` still fall on the building.

Resize each result to exactly 1920 × 1080 or 1080 × 1920 and save it as WebP (quality about 80) in `public/tour/`.

### 3. One clip per pair of scenes

```bash
node scripts/tour/capture.mjs --clips
```

This films the 3D camera's straight move between the two cameras, at 24 frames a second, into
`.capture/previs/<from>-<to>-<wide|tall>.mp4`. It needs ffmpeg.

Make each clip with a video model that takes a first frame, a last frame and a reference video. Use the two
photographs as the first and last frames, and the previs clip as the reference. Ask for 4 seconds, one straight move,
no sound. Use this prompt:

> The input video is only a 3D previsualization: use it as the guide for the camera move and never copy its look. The
> first frame is @image1 and the last frame is @image2. Keep [the subject] exactly as in the images, one straight
> move, no warping, no new objects.

Each clip plays both ways. Make the way back by reversing the clip:

```bash
ffmpeg -i tower-pool-wide.mp4 -vf reverse -an -c:v libx264 -pix_fmt yuv420p -crf 23 -movflags +faststart pool-tower-wide.mp4
```

Encode every clip for the web as H.264, `yuv420p`, `+faststart`, with no audio track.

A generated clip often starts or ends a little off its photographs. Dissolve the two stills into its first and last
half second, before reversing, so the photograph hands over to the clip without a jump:

```bash
ffmpeg -i raw.mp4 -loop 1 -t 4 -i tower-wide.webp -loop 1 -t 4 -i pool-wide.webp -an -filter_complex \
  "[0]scale=1280:720,setsar=1,fps=24[v];[1]scale=1280:720,setsar=1,fps=24,format=rgba,fade=out:st=0.15:d=0.45:alpha=1[a];[2]scale=1280:720,setsar=1,fps=24,format=rgba,fade=in:st=3.5:d=0.45:alpha=1[b];[v][a]overlay=shortest=1[x];[x][b]overlay=shortest=1,format=yuv420p" \
  -t 4 -c:v libx264 -crf 23 -movflags +faststart tower-pool-wide.mp4
```

### 4. The turns (optional)

The current tour has none. A scene with `turn` (`{ "mode": "orbit" | "look", "deg": … }`) can be turned by hand. The capture script films an
even camera turn from the scene's camera: round the building's target (`orbit`) or round where the camera stands
(`look`), `deg` degrees (negative is clockwise seen from above):

```bash
node scripts/tour/capture.mjs --turns --size=640x360   # → .capture/previs/<scene>-turn-wide.mp4
node scripts/tour/capture.mjs --turns --size=360x640   # → .capture/previs/<scene>-turn-tall.mp4
```

A small size is enough: the video model only takes the move from it. Then one clip per turn, with the scene's
photograph as the first frame and the previsualization as the motion guide:

> The input video is only a 3D previsualization: use it as the guide for the camera move and never copy its look.
> The first frame is @image1. The camera orbits slowly and evenly around [the building] … exactly as in the
> previsualization. Keep every building exactly as in the image, photoreal, one smooth constant-speed orbit, no cuts,
> no warping, no new objects, no people, no text.

Cut it into 48 frames (every other frame) on four sheets of 4 × 3, each frame 640 × 360 (360 × 640 upright), with the
photograph blended into the first four frames so that frame 0 is exactly the photograph, saved as
`public/tour/<scene>-turn-<fmt>-<0..3>.webp`. Any image tool will do; the frames are read from the sheet's own size.

Make the day set the same way from the day photograph (`<scene>-turn-<fmt>-day-<k>.webp`) when `tour.day` is on.

### 5. In the site

The site opens on `tour.intro` (above the city) and flies in to `tour.start` by itself, unless the visitor touches it
first (not with `?test`, and not when the address asks for something, such as `#store=…`). The tour covers the page;
only the site's header (name, day / night, sound, language) stays above it. The 3D map rests underneath: its
animation frames are held until _Map & directions_ is pressed. The map gives the tour its camera as `window.__map`
(`src/map/main.js`), so it opens on the view the tour was on (`coverFov` matches the picture's field of view).

- A pick with `unit` is a home: tapping it lights its outline, shows a tip with the type's facts from `plate.json`
  and fills the pill; tapping it again, or _Step inside_, goes to its scene (which has the same `unit`).
- A scene with `unit` shows `Inside <type>`, the unit number, its levels and its side, and the floor plan on request.
- A clip with `video: false` has no film yet: the picture pushes in on the chosen home and dissolves into the next.
- A pick with `to` plays the clip there; one with `card` shows the card (and `store` adds a button to the same
  entry on the 3D map). A room's own `card` shows when it is reached.
- A drag sideways turns a scene that has a `turn` (`scrub` in `src/map/core/tour.js`; the arrow keys too).
- `#view` opens the first view, `#view=<scene>` a view, `#view=auto` plays them all for a screen recording (it stops
  on the last one with `data-done` set on `.film`).
- By day the day pictures are shown when `tour.day` is `true`; otherwise the dusk set is used both day and night. A
  scene's `titleDay` replaces its title over the day picture.

A browser script that waits on the tour must poll on a timer (`polling: 100` in Puppeteer), not on animation frames.
With reduced motion, clips are replaced by cross-fades. If a clip has not loaded, the photograph takes over; if a
turn's frames have not loaded, the photograph stays.

### 6. A video for social posts

```bash
node scripts/tour/reel.mjs               # 9:16 → .capture/reel-tall-en.mp4
node scripts/tour/reel.mjs --fmt=wide    # 16:9 → .capture/reel-wide-en.mp4
node scripts/tour/reel.mjs --lang=zh     # in another of the site's languages
```

The script plays the same route as `#view=auto`. It holds each scene, lights the pick that leads on, then flies
there. The held pictures are screenshots of the tour page, so the outlines, labels and the artist's-impression note
are what visitors see. The note stays on during the clips. It needs the site running, ffmpeg and Chrome.

## Checks

- `npm test`: the tour logic, and that the config hangs together (every pick leads somewhere, every scene can be
  reached, every pick has an outline in both formats, every home on the floor exists in `plate.json` and leads
  into its own scene).
- `node tests/e2e/sweep.mjs --local-map`, and with `--phone`: opens `#view` and checks the impression note, the title,
  that every home is on the floor and the buttons are at least 44 px, that tapping a home names it and _Step
  inside_ leads into it and _Pick another home_ out, that the map rests under the tour, and that
  _Map & directions_ starts the live 3D map with a way back.
