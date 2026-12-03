<div align="center">

# art-kit

<!-- visual:start -->
<p align="center">
  <img src="assets/readme/card.svg" alt="art-kit — The art primitives Forge was missing: an indexed palette, a pixel canvas, draw ops, a delta undo stack, dithering, median-cut quantisation and sprite sheets." width="100%">
</p>
<!-- visual:end -->

[![License: PolyForm Noncommercial 1.0.0](https://img.shields.io/badge/license-PolyForm%20Noncommercial%201.0.0-2e7d32)](LICENSE)

![Screenshot](docs/shot.png)
**The art primitives Forge was missing.** Zero dependencies, one file, no assets.

palette · pixel canvas · draw ops · undo · dithering · median-cut · sprite sheets · isometric · sketch loop

</div>

---

## The two halves

- **STATIC pixel art** — an indexed palette, a pixel canvas that scales with **nearest-neighbour** (smoothing off by default — the classic trap), draw ops, a delta undo stack, dithering, median-cut quantisation, sprite sheets, and the isometric mapping.
- **LIVE generative visuals** — a frame loop (`Art.sketch`) you can run on its own or drive from `game-kit`'s fixed timestep, so a sketch is reproducible from a fixed step.

Both, from one kit.

## What's in it

| | |
|---|---|
| `palette` | an indexed palette from a Lospec-style list, with `swap`, `cycle` and `nearest`; plus `palette.named("pico8")` and `palette.ramp(from, to, steps)` — build a palette instead of copying one |
| `canvas` | an indexed pixel buffer: `set`, `line`, `rect`, `ellipse`, `fill`, `mirror` |
| `scale` | nearest-neighbour upscaling (never smooths) |
| `history` | a bounded undo/redo stack that stores **deltas, not whole frames** |
| `dither` | ordered (Bayer) and Floyd–Steinberg |
| `quantize` | median-cut to N colours, so a photo becomes pixel art |
| `spriteSheet` / `sliceSprite` | a sheet + JSON atlas, with a slicing round-trip |
| `tilemap` | a grid of tile ids (`-1` = no tile, so tile `0` stays legal): `get`/`set`, pixel→tile by **floor**, `fillRect`, a capped iterative `floodFill`, 4-bit `autotile` masks, 8-bit `autotile8` blob indices, and `toCanvas(tiles)` |
| `anim` | a timeline over frames: `at(t)` is a **pure function of time**, `pingpong` without repeated endpoints, `fps 0` frozen instead of `NaN` |
| `generate` | a **seeded** sprite generator (`Art.rng`, mulberry32) that is mirror-symmetric by construction, never empty, and rebuilds an asset folder from one number (`generateSet`) |
| `iso` | the cartesian ↔ isometric coordinate mapping |
| `sketch` | a setup-once / draw-every-frame loop |

## Palettes as data *(1.3.0)*

Two halves, and the second is the point.

**One named set** — PICO-8's 16 base colours in index order, as the PICO-8 wiki lists
them. It is here because a 16-colour constraint is the most useful discipline in pixel
art, and because every *other* palette this kit could ship would be a copy of somebody's
PNG — which is what `tools/check-assets.mjs` exists to stop.

**A ramp generator** — because a palette that reads well is not 16 unrelated colours, it
is four ramps of four with the hue drifting as they lighten. That technique is the one
thing every good palette in the wild shares, and generating it keeps the palette yours:

```js
var p = Art.palette.named("pico8");            // 16 colours, nearest(255,0,77) === 8

// a 16-colour palette of your own: four ramps of four
var mine = Art.palette.ramps([
  { from: "202060", to: "f0e0c0", steps: 4 },  // the sky
  { from: "101820", to: "5a6a78", steps: 4 },  // the stone
  { from: "301018", to: "c05040", steps: 4 },  // the heat
  { from: "000000", to: "ffffff", steps: 4 }   // the ink
], { hueShift: 30, satBoost: 0.15 });
Art.canvas(64, 64, Art.palette(mine));
```

| Rule | Why |
| --- | --- |
| The ends are exactly the colours you passed | Interpolating and rounding lands one off, and the palette stops matching the rest of the art |
| One step is a colour, not an empty list | An empty palette makes `nearest()` return `-1` and every draw op silently no-ops |
| The hue takes the short way round | Red to magenta is 60° backwards, not 300° forwards through green — the long way turns the middle of the ramp green |
| A grey ramp stays grey | Grey has no hue; interpolating one invents a tint nobody asked for |
| `hueShift` moves the middle only | The classic warm-highlight, cool-shadow drift, without touching either end |

### Bringing a pack's palette in

A palette copied out of a PNG by hand is a list of numbers nobody can check. This reads
the pack you actually downloaded, on your machine, and writes the JSON with its
provenance attached:

```
node tools/palette-from-pack.mjs --from ~/packs/kenney-platformer \
  --name "Kenney Platformer" --author "Kenney" --licence CC0-1.0 \
  --source https://kenney.nl/assets/pixel-platformer --top 16 --out palette.json
```

Reads PNG (8-bit, non-interlaced) and the text formats `.hex`, `.gpl`, `.pal`, counting
pixels so the palette is what the pack actually looks like. `--all` for every distinct
colour, `--top N` for the N most used, `--js` for a literal you can paste into
`Art.palettes`. No dependencies — the decoder is inflate and the five scanline filters.

The reader states provenance it cannot know as `unknown`, never as a guess: an unstated
licence is `unknown`, which is exactly what `tools/check-assets.mjs` refuses to let into
a repository.

## Blob autotiling *(1.2.0)*

The 4-bit mask answers "which of my four sides touch me". A tileset with rounded
corners needs the other four answers, and two rules decide them:

- **A corner counts only when both its sides do.** With a diagonal spur — the tile at
  NE filled, N and E empty — the corner bit alone describes a shape no blob set
  contains, and the renderer picks whatever tile 48 wraps to.
- **There are exactly 47 shapes.** Not 256, not 16. Every mask that survives the corner
  rule is one of 47, and `Art.blobIndex` numbers them by mask value: `0` is an island,
  `46` is solid ground. That is a stable order but **not** Tiled's Wang order —
  `Art.blobMasks` is exported so a set authored elsewhere is remapped, not guessed at.

```js
var shapes = Art.blobMasks;              // the 47 masks, ascending
Art.blobIndex(255);                      // 46 — solid ground
Art.blobIndex(16);                       // -1 — a corner with no sides is not a shape
var idx = map.autotile8();               // 0..46 per tile, -1 for empty
var side = map.autotile8({ corners: false });   // the plain 16-shape mask
```

## Usage

```js
var Art = require("./art-kit.js");        // Node; in a browser it is window.Art

var pal = Art.palette("1a1c2c 5d275d b13e53 ef7d57");   // a Lospec-style list
var c = Art.canvas(32, 32, pal);
c.rect(4, 4, 24, 24, 2, true).ellipse(16, 16, 10, 10, 3, true);

var big = Art.scale(c, 8);                 // nearest-neighbour, crisp
var hist = Art.history(c, { limit: 100 }); // undo/redo over deltas
hist.begin(); c.set(0, 0, 1); hist.commit();
hist.undo();

var pal2 = Art.palette(Art.quantize(pixels, 16));       // median-cut a photo
var sheet = Art.spriteSheet([frame0, frame1]);          // sheet + atlas

// 1.1.0 — a level, its timeline, and a seeded creature to put in it
var map = Art.tilemap({ w: 20, h: 12, tileW: 16, tileH: 16 });
map.floodFill(0, 0, 1);                                 // lay a floor
var walls = map.autotile();                             // N=1 E=2 S=4 W=8 per tile
var blob  = map.autotile8();                            // 0..46 — one of the 47 blob shapes
var level = map.toCanvas(tileCanvases);                 // compose it into one canvas

var hero = Art.generate({ seed: 2026, w: 16, h: 16, density: 0.8 });
var walk = Art.anim([hero, Art.generate({ seed: 77, w: 16, h: 16 })], { fps: 8, pingpong: true });
walk.at(0.3);                                           // the frame for that moment, always
```

## Licence position (read this)

Everything here is **reimplemented from published technique**; permissive reference projects are named only in comments, and **no code is copied**. In the survey behind this kit: Aseprite is not open source (learn, never copy); Data-Pixels and pixel8 carry **no licence**; six tools are copyleft — none of their code is used. The permissive references (piskel, Pixelorama, PixelCraft, poxi, and the isometric mapping from isometric-contributions) are cited as ideas.

## Assets

Every binary asset in this repository is declared in `ASSETS.json` with a source and a
licence, and `node tools/check-assets.mjs` — run in CI — fails on an undeclared file, a
missing source, or a copyleft licence this licence cannot carry.

## Tests

```
node test-node.js
118 passed, 0 failed
```

Covers the spec's required cases — a **nearest-neighbour scaling** case, a **dithering pattern** case, a **median-cut** case with a known input, a **sprite-sheet export round-trip**, a **tilemap** case (floor, flood-fill bounds, autotile masks), a **timeline** case (pure `at(t)`, pingpong without repeated endpoints) and a **procedural sprite** case (same seed, same sprite; mirror symmetry; never empty) — plus the palette, every draw op, the bounded delta undo stack, the isometric mapping and the sketch loop. All headless.

1.2.0 adds the blob set: exactly 47 legal shapes, a corner that needs both its sides, every legal mask mapped to its own index, a solid block's middle, a top-left corner tile keeping its SE bit, `corners: false`, and a diagonal spur that must not invent a corner.

The 1.1.0 additions were **mutation-tested ten ways** and all ten are caught by an assertion (floor→truncate in `at`, a flood fill that re-fills, swapped E/W autotile bits, `toCanvas` ignoring the tile id, pingpong repeating its endpoints, rounded instead of floored time, mirroring only on even widths, dropping the non-empty guarantee, ignoring the body shape, and `Art.version` drifting from `VERSION`).

## Support

<img src="docs/assets/support-portrait.jpg" width="72" height="72" alt="Dr. Sohil Momin" align="left" style="border-radius:50%;margin-right:1rem">

Free, offline, accountless — and staying that way. If it earned its keep:

| | |
|---|---|
| UPI (India) | `drsohilboi@ybl` — payee Dr. Sohil Momin, open amount, or scan [the QR](docs/assets/upi-qr.svg) |
| GitHub Sponsors | [github.com/sponsors/drsamonline](https://github.com/sponsors/drsamonline) |
| Ko-fi | [ko-fi.com/matneo](https://ko-fi.com/matneo) |
| PayPal | [paypal.me/drsohilmomin](https://paypal.me/drsohilmomin?locale.x=en_GB&country.x=IN) |
| My books | [Amazon author store](https://www.amazon.com/stores/author/B08ZT331LY/allbooks?ccs_id=aed72b9f-71d9-41dc-adee-e9368a317acc) |
| More apps | [drsamonline.github.io](https://drsamonline.github.io/) |
| Email | [sohilmomin2000@gmail.com](mailto:sohilmomin2000@gmail.com) |

Nothing is gated behind it: no accounts, no tracking, no network requests.

## License

PolyForm Noncommercial — see [LICENSE](LICENSE). © 2026 Dr Sohil Momin.