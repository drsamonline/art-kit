#!/usr/bin/env node
/* tools/palette-from-pack.mjs — read a sprite pack's real colours and emit them as
 * palette data for art-kit.
 *
 *   node tools/palette-from-pack.mjs --from ~/packs/kenney-platformer \
 *     --name "Kenney Platformer" --author "Kenney" --licence CC0-1.0 \
 *     --source https://kenney.nl/assets/pixel-platformer --top 16 --out palette.json
 *
 * Why a tool and not a shipped list: this kit does not vendor other people's assets,
 * and a palette copied out of a PNG by hand is a list of numbers nobody can check.
 * This reads the pack you actually downloaded, on your machine, and writes the JSON
 * with its provenance attached — which is also what tools/check-assets.mjs wants for
 * the pack itself if you ever commit it.
 *
 * Reads: PNG (8-bit, non-interlaced), and the text palette formats .hex, .gpl, .pal.
 * Writes: JSON in the shape Art.palettes uses, or the JS literal with --js.
 *
 * No dependencies: the PNG decoder below is inflate + the five scanline filters.
 */

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const argv = process.argv.slice(2);
function arg(name, dflt) {
  const i = argv.indexOf(`--${name}`);
  return i > -1 && argv[i + 1] ? argv[i + 1] : dflt;
}
const flag = (name) => argv.includes(`--${name}`);

const from = arg("from");
if (!from) {
  console.error("usage: palette-from-pack.mjs --from <file-or-dir> [--top 16] [--out palette.json] [--js]");
  process.exit(2);
}

/* ---------------------------------------------------------------- PNG */
function decodePng(buf) {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < 8; i++) if (buf[i] !== sig[i]) throw new Error("not a PNG");

  let pos = 8, width = 0, height = 0, depth = 0, colorType = 0, interlace = 0;
  const idat = [];
  let palette = null;

  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString("ascii", pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      depth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === "PLTE") {
      palette = [];
      for (let i = 0; i + 2 < data.length; i += 3) palette.push([data[i], data[i + 1], data[i + 2]]);
    } else if (type === "IDAT") {
      idat.push(data);
    } else if (type === "IEND") {
      break;
    }
    pos += 12 + len;
  }

  if (depth !== 8) throw new Error(`only 8-bit PNGs (this is ${depth}-bit)`);
  if (interlace !== 0) throw new Error("interlaced PNGs are not supported");
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colorType];
  if (!channels) throw new Error(`unsupported PNG colour type ${colorType}`);

  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const out = Buffer.alloc(stride * height);
  let p = 0;

  for (let y = 0; y < height; y++) {
    const filter = raw[p++];
    const line = raw.subarray(p, p + stride);
    p += stride;
    const prev = y > 0 ? out.subarray((y - 1) * stride, y * stride) : null;
    const cur = out.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? cur[x - channels] : 0;
      const b = prev ? prev[x] : 0;
      const c = prev && x >= channels ? prev[x - channels] : 0;
      let v = line[x];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      } else if (filter !== 0) throw new Error(`unknown scanline filter ${filter}`);
      cur[x] = v & 255;
    }
  }

  const pixels = [];
  for (let i = 0; i < out.length; i += channels) {
    let r, g, b, alpha = 255;
    if (colorType === 0) { r = g = b = out[i]; }
    else if (colorType === 4) { r = g = b = out[i]; alpha = out[i + 1]; }
    else if (colorType === 2) { r = out[i]; g = out[i + 1]; b = out[i + 2]; }
    else if (colorType === 6) { r = out[i]; g = out[i + 1]; b = out[i + 2]; alpha = out[i + 3]; }
    else { const e = palette && palette[out[i]]; if (!e) continue; [r, g, b] = e; }
    if (alpha === 0) continue;                       // a transparent pixel is not a colour
    pixels.push([r, g, b]);
  }
  return { width, height, pixels };
}

/* ------------------------------------------------------------ text formats */
function parseTextPalette(text) {
  const out = [];
  const push = (r, g, b) => out.push([r | 0, g | 0, b | 0]);
  const lines = text.split(/\r?\n/);
  for (const line of lines) {
    const s = line.trim();
    if (!s || s.startsWith(";") || s.startsWith("#") && !/^#[0-9a-f]{3,8}$/i.test(s) || /^GIMP Palette/i.test(s) || /^Name:/i.test(s) || /^Columns:/i.test(s)) continue;
    let m = s.match(/^#?([0-9a-f]{6})$/i);
    if (m) { push(parseInt(m[1].slice(0, 2), 16), parseInt(m[1].slice(2, 4), 16), parseInt(m[1].slice(4, 6), 16)); continue; }
    m = s.match(/^(\d{1,3})\s+(\d{1,3})\s+(\d{1,3})/);           // GIMP .gpl and JASC rows
    if (m) push(+m[1], +m[2], +m[3]);
  }
  return out;
}

/* ---------------------------------------------------------------- collect */
const target = path.resolve(from);
const files = [];
if (fs.statSync(target).isDirectory()) {
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      const st = fs.statSync(full);
      if (st.isDirectory()) walk(full);
      else if (/\.(png|hex|gpl|pal|txt)$/i.test(name)) files.push(full);
    }
  };
  walk(target);
} else {
  files.push(target);
}
if (!files.length) {
  console.error(`no PNG or palette files under ${target}`);
  process.exit(1);
}

const counts = new Map();
let pixelTotal = 0, skipped = 0;

for (const file of files) {
  try {
    const buf = fs.readFileSync(file);
    let pixels;
    if (/\.png$/i.test(file)) pixels = decodePng(buf).pixels;
    else pixels = parseTextPalette(buf.toString("utf8"));
    for (const [r, g, b] of pixels) {
      const key = ((r << 16) | (g << 8) | b).toString(16).padStart(6, "0");
      counts.set(key, (counts.get(key) || 0) + 1);
      pixelTotal++;
    }
  } catch (e) {
    skipped++;
    console.error(`skip ${path.basename(file)}: ${e.message}`);
  }
}

const top = Number(arg("top", "16"));
const all = flag("all");
const colors = [...counts.entries()]
  .sort((a, b) => (b[1] - a[1]) || a[0].localeCompare(b[0]))
  .slice(0, all ? counts.size : top)
  .map(([hex]) => hex);

const record = {
  id: arg("id", (arg("name", "pack") || "pack").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")),
  name: arg("name", path.basename(target)),
  author: arg("author", "unknown"),
  source: arg("source", "unknown"),
  licence: arg("licence", "unknown"),
  note: `${all ? counts.size : Math.min(top, counts.size)} of ${counts.size} distinct colours by pixel count, from ${files.length - skipped} file(s)`,
  colors
};

const out = arg("out");
if (flag("js")) {
  const literal = `  Art.palettes[${JSON.stringify(record.id)}] = ${JSON.stringify(record, null, 2).split("\n").join("\n  ")};\n`;
  if (out) fs.writeFileSync(out, literal);
  else process.stdout.write(literal);
} else {
  const json = JSON.stringify(record, null, 2) + "\n";
  if (out) fs.writeFileSync(out, json);
  else process.stdout.write(json);
}

console.error(`${colors.length} colours from ${pixelTotal} pixels across ${files.length - skipped} file(s)` +
  (skipped ? `, ${skipped} skipped` : ""));
if (!out) console.error("(--out <file> to write it; --js for a paste-ready literal)");
