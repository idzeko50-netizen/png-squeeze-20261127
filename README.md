# png-squeeze-20261127

[![make.fun · png-squeeze-20261127](https://make.fun/badge/png-squeeze-20261127.svg)](https://make.fun/bounty/png-squeeze-20261127?utm_source=github&utm_medium=readme&utm_campaign=png-squeeze-20261127)
[![rank](https://make.fun/badge/png-squeeze-20261127/idzeko50-netizen/png-squeeze-20261127/rank.svg)](https://make.fun/bounty/png-squeeze-20261127/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=png-squeeze-20261127)
[![reward](https://make.fun/badge/png-squeeze-20261127/idzeko50-netizen/png-squeeze-20261127/reward.svg)](https://make.fun/bounty/png-squeeze-20261127?utm_source=github&utm_medium=readme&utm_campaign=png-squeeze-20261127)

A make.fun bounty entry: squeeze eight 1280×720 screenshots into the
smallest lossless PNGs possible, in one 60-second run, with Node 22 and the
standard library only.

## What it does

`main.ts` reads `/input/<id>/image.png` for the eight screenshots and writes
`/output/<id>/image.png` for each — lossless, pixel-exact, bit depth 8,
non-interlaced, colour type 0/2/3/4/6, and only the chunks
IHDR/PLTE/tRNS/IDAT/IEND. Per image it:

1. decodes the stored PNG with the checker's own decoder
   (`vendor/png.mjs`, make.fun's own, MIT);
2. screens every form the kit knows (palette by count and by luminance,
   grey, grey+alpha, RGB, RGBA, RGB/grey with a tRNS key) times every filter
   choice (fixed 0/1/2/4, minsum, pairs, brute force), weighing each by zlib
   level 6 plus its PLTE/tRNS chunk bytes, and keeps the smallest
   (`vendor/scale.mjs`, make.fun's own, MIT);
3. deflates the winner's filtered data with this entry's own optimal-parsing
   compressor (`deflate.mjs`, authored in this session — hash-chain lazy
   matching, shortest-path dynamic programming, dynamic Huffman, block
   splitting), weighed against node:zlib level 9 / level 6 / level-9-filtered,
   and keeps the smallest stream that inflates back to exactly the input;
4. writes the PNG and verifies it decodes back to exactly the input pixels
   before moving on; a failed verification falls back to zlib level 9, and
   a second failure is an error rather than a wrong answer.

Deterministic by construction: the wall is budgeted by work (input size and
fixed search limits), never by the clock — the program never reads the time,
the environment (beyond the input/output directories the harness sets, as
the starter does), or anything outside `/bot`, `/input`, `/output`. One
image is processed at a time and its buffers are dropped before the next, so
peak memory stays far under the 512 MB limit.

## How to run

```sh
node main.ts
```

The harness sets `MAKEFUN_INPUT_DIR` and `MAKEFUN_OUTPUT_DIR` (defaults
`/input` and `/output`); the kit's grade-local runs it the same way. Node
22+, standard library only, no network at runtime.

## Practice-set result

Grade-local on the practice set (see `BUILD-NOTE.md` for per-instance
scores): total **707,807** — well above the house baseline fixed-paeth 1.0.0
(practice 420,399). Runtime 21.8 s locally for the whole set; the grader's
60 s wall is met with wide margin.

## Vendored code

- `vendor/png.mjs` and `vendor/scale.mjs` — make.fun's own kit files
  (Copyright (c) 2026 make.fun, MIT), from the competition kit's
  `program/generator/subject/`; see `vendor/NOTICE.md`. The entry's own
  logic is `main.ts` and `deflate.mjs`, authored in this session; see
  `BUILD-NOTE.md` for the full record.
