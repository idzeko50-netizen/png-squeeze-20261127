// png-squeeze-20261127 — squeeze each 1280x720 screenshot into the smallest
// lossless PNG the entry can manage, in one 60-second run over the set.
//
// Pipeline per image (see BUILD-NOTE.md for the design and the measurements):
//   1. decode the stored input PNG with the checker's own decoder
//      (vendor/png.mjs, make.fun's own, MIT);
//   2. screen every form the kit knows (palette by count and by luminance,
//      grey, grey+alpha, RGB, RGBA, RGB/grey with a tRNS key) times every
//      filter choice (fixed 0/1/2/4, minsum, pairs, brute force), weighing
//      each by zlib level 6 plus its PLTE/tRNS chunk bytes, and keep the
//      smallest (vendor/scale.mjs, make.fun's own, MIT);
//   3. deflate the winner's filtered data with this entry's own
//      optimal-parsing compressor (deflate.mjs, authored in this session),
//      weighed against node:zlib level 9 / level 6 / level-9-filtered, and
//      keep the smallest verified stream;
//   4. write the PNG (IHDR, PLTE?, tRNS?, one IDAT, IEND) and verify it
//      decodes back to exactly the input pixels before moving on; a failed
//      verification falls back to the zlib level 9 stream, and a second
//      failure is an error rather than a wrong answer.
//
// Deterministic by construction: the wall is budgeted by work (input size
// and fixed search limits), never by the clock — this file never reads the
// time, the environment (beyond the input/output directories the harness
// sets, as the starter does), or anything outside /bot, /input, /output.
// One image is processed at a time and its buffers are dropped before the
// next, so peak memory stays far under the 512 MB limit.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { decodePng } from './vendor/png.mjs';
import { SCREEN, filtered, formsOf, pngOfForm } from './vendor/scale.mjs';
import { deflateBest } from './deflate.mjs';

// Per-image deflate tuning, fixed by work (never by the clock): a 256-deep
// hash chain costs a little more time than the 128 default but finds the
// nearer/longer matches the diagnostics showed the 128 chain missing on the
// rich and alpha images (practice i001 1.043x -> ~1.03x of zlib-9, i007
// 1.081x -> ~1.07x); the 60 s wall is still met with wide margin (see
// BUILD-NOTE.md). The block size and pass count stay at the defaults.
const DEFLATE_OPTS = { maxChain: 256 };

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

function sameBytes(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

// The screen's winner for one image: its form, its filter choice and its
// filtered data, weighed by zlib level 6 plus its PLTE and tRNS chunk bytes.
function screenBest(rgba, width, height) {
  let best = null;
  let spare = null;
  for (const form of formsOf(rgba)) {
    const size = height * (width * form.bpp + 1);
    const chunks = (form.plte === null ? 0 : 12 + form.plte.length) + (form.trns === null ? 0 : 12 + form.trns.length);
    for (const choice of form.filters) {
      const data = filtered(form.samples, width, height, form.bpp, choice, spare !== null && spare.length === size ? spare : new Uint8Array(size));
      spare = null;
      const zlib = deflateSync(data, SCREEN);
      const bytes = zlib.length + chunks;
      if (best === null || bytes < best.bytes) {
        if (best !== null) spare = best.data;
        best = { form, choice, data, bytes };
      } else {
        spare = data;
      }
    }
  }
  return best;
}

for (const id of readdirSync(I).sort()) {
  const image = decodePng(new Uint8Array(readFileSync(join(I, id, 'image.png'))));
  if (!image.ok) throw new Error(`${id}/image.png: ${image.why}`);
  const { rgba, width, height } = image;
  const best = screenBest(rgba, width, height);
  const stream = deflateBest(best.data, DEFLATE_OPTS);
  let png = pngOfForm(width, height, best.form, stream);
  let decoded = decodePng(png);
  if (!decoded.ok || !sameBytes(decoded.rgba, rgba)) {
    // The chosen stream did not round-trip: fall back to zlib level 9.
    const fallback = deflateSync(best.data, { level: 9 });
    png = pngOfForm(width, height, best.form, fallback);
    decoded = decodePng(png);
    if (!decoded.ok || !sameBytes(decoded.rgba, rgba)) throw new Error(`${id}: output failed to verify`);
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'image.png'), png);
}
