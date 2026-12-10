# Photo views

The 3D map wears photographs. Each one is taken from the 3D model at a fixed camera, so the map puts its own camera
exactly there and shows the picture over the 3D. The map's labels stay on top and line up with it. A drag, a zoom or
any flight hands the view back to the live 3D from the same spot. The visitor picks one thing on each photograph:
its outline comes from the 3D model, so it sits on the right part of the picture. The pick plays a short clip to the
next view, or opens that home type or facility on the 3D map. Views inside the building are photographs only, with
Back. The method follows Omnya Lab's "3D AI Mastery" guide:
the 3D model in real metres fixes every camera and every outline, and AI only adds materials and light.

Every picture is an artist's impression and is labelled that way on screen (`tour.note`, 示意). None of it shows
real interiors or finished works.

## What is where

| Part                          | File                                                                                |
| ----------------------------- | ----------------------------------------------------------------------------------- |
| Scenes, cameras, picks, clips | `site.config.json` → `tour` (schema: `site.config.schema.json`)                     |
| Player (in the site)          | `src/tour/tour.js`, `src/tour/tour.css` → `public/map/tour.js`                      |
| Player logic (tested)         | `src/map/core/tour.js`, `tests/unit/tour.test.mjs`                                  |
| Pick outlines                 | `src/tour/spots.json` (written by the capture script)                               |
| Capture hooks (not shipped)   | `src/capture/` → `.capture/map.js`                                                  |
| Capture script                | `scripts/tour/capture.mjs`, outline tracing in `scripts/tour/outline.mjs`           |
| Reel for social posts         | `scripts/tour/reel.mjs` → `.capture/reel-<wide\|tall>-<lang>.mp4`                   |
| Media                         | `public/tour/<scene>-<wide\|tall>.webp`, `public/tour/<from>-<to>-<wide\|tall>.mp4` |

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

### 4. In the site

The site opens on the first view's photograph, over the 3D map at the same camera (not with `?test`, and not when the
address asks for something, such as `#store=…`). The camera's field of view is set so the picture and the 3D line up
on any screen shape (`coverFov` in `src/map/core/tour.js`); it eases back to the map's own after the photograph goes.
The map gives the photo views its camera as `window.__map` (`src/map/main.js`).

- A drag, a zoom, a tap on a home type or Reset view: the photograph fades and the 3D carries on from that view.
- _Photo view_, first in the Explore row: flies the 3D camera to the nearest outside view, then shows its photograph.
- `#view` opens the first view, `#view=<scene>` a view, `#view=auto` plays them all for a screen recording (it stops
  on the last one with `data-done` set on `.film`).
- By day the day pictures are shown when `tour.day` is `true` (`<scene>-<fmt>-day.webp`,
  `<from>-<to>-<fmt>-day.mp4`); otherwise the dusk set is used both day and night. A scene's `titleDay` replaces its
  title over the day picture (for a title that names the hour, such as "at dusk").
- The picks are placed beside their spot, flipped to the other side, or shrunk to a dot when they would run off the
  screen or under the header, the panel or the caption; a dot's pick shows as a button instead. A map label under a
  pick is hidden while the photograph is up.

The map rests while a photograph covers it: its animation frames are held until the visitor does something. A
browser script that waits on a photograph must poll on a timer (`polling: 100` in Puppeteer), not on animation
frames. With reduced motion, clips are replaced by cross-fades. If a clip has not loaded, the photograph takes over.

### 5. A video for social posts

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
  reached, every pick has an outline in both formats).
- `node tests/e2e/sweep.mjs --local-map`, and with `--phone`: opens `#view` and checks that every pick is on the
  screen and at least 44 px tall. It plays a clip to the next view and one into a room, checks Back, that the map
  rests under a photograph, and that a drag hands the view back to the live 3D.
