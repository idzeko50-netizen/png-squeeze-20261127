# BUILD-NOTE — png-squeeze-20261127

Entry for the make.fun bounty "Squeeze screenshots into the smallest PNG,
27 November 2026" (slug `png-squeeze-20261127`, $100, 50 paid places).
Built in a recorded session on 2026-11-27. Repo:
`idzeko50-netizen/png-squeeze-20261127` (created by the parent run).

## Design

`main.ts` (Node 22, stdlib only, no network at runtime) answers the eight
1280×720 screenshots in one run: reads `/input/<id>/image.png`, writes
`/output/<id>/image.png` — lossless, pixel-exact, bit depth 8,
non-interlaced, colour type 0/2/3/4/6, only IHDR/PLTE/tRNS/IDAT/IEND.
Per image:

1. **Decode** with the checker's own decoder (`vendor/png.mjs`).
2. **Screen** every form the kit knows (palette by count and by luminance,
   grey, grey+alpha, RGB, RGBA, RGB/grey with a tRNS key) times every filter
   choice (fixed 0/1/2/4, minsum, pairs, brute force), weighing each by zlib
   level 6 plus its PLTE/tRNS chunk bytes; keep the smallest
   (`vendor/scale.mjs`). Per-theme strategy falls out of the screen itself
   (flat → palette, grey → type 0, alpha → type 4/6 with tRNS where it wins,
   rich → RGB); nothing is hardcoded per instance, so the scored set (a
   different seed, same theme cycle) is handled the same way.
3. **Deflate** the winner's filtered data with this entry's own compressor
   (`deflate.mjs`), weighed against node:zlib level 9 / level 6 /
   level-9-filtered; keep the smallest stream that inflates back to exactly
   the input.
4. **Write and verify**: the PNG is decoded back and compared RGBA-exact
   before moving on; a failed verification falls back to zlib level 9, and a
   second failure is an error rather than a wrong answer.

Deterministic by construction: the wall is budgeted by work (input size and
fixed search limits), never by the clock — `main.ts` never reads the time,
the environment (beyond the input/output directories the harness sets, as
the starter does), or anything outside `/bot`, `/input`, `/output`. One
image is processed at a time and its buffers are dropped before the next, so
peak memory stays far under the 512 MB limit.

## Skills used

- `make_fun_bounties` — the playbook for this whole entry (repo-first,
  skills-per-entry, transcript/bundle/check rules). Read before building.

## Repos / files vendored

- The competition kit itself (`fresh-kit-pngsq2-2026-11-27`,
  `png-squeeze-01-run-20261127-kit/`), make.fun's own, MIT, Copyright (c)
  2026 make.fun:
  - `program/generator/subject/png.mjs` → `vendor/png.mjs` (byte-for-byte)
  - `program/generator/subject/scale.mjs` → `vendor/scale.mjs` (byte-for-byte)
  - `starter/LICENSE` → `LICENSE` (MIT)
  - Attribution in `vendor/NOTICE.md` and `README.md`.
- The kit's `RULES.txt` was read top to bottom and governs; the house
  baseline's `main.ts` was read only to understand the rules and was **not**
  copied. No other entrant's entry was cloned or reused. No native modules,
  wasm blobs, or network loads at runtime.

## What was authored in this session

- `deflate.mjs` — a pure-JS optimal-parsing DEFLATE compressor, written
  fresh in this session (stdlib only; node:zlib is used only for the
  fallback/verification streams in `deflateBest`):
  - DEFLATE tables (length/distance codes, code-length order, fixed tables)
    and a Huffman length builder with Kraft-restoring length limiting
    (max 15 bits);
  - canonical code construction and an LSB-first bit writer;
  - a hash-chain LZ77 matcher (15-bit hash, 32 KiB window, max match 258,
    extension from the previous position, bounded chain walk, smallest
    distance among maximal matches);
  - a lazy-matching pass that seeds the bit-cost model;
  - a shortest-path dynamic-programming parse over all positions with
    per-length candidate lengths, re-estimated over two passes for inputs
    ≤ 1 MiB;
  - dynamic vs fixed vs stored block choice by exact bit cost, block
    splitting, Adler-32, and a zlib wrapper;
  - `deflateBest`: keeps the smallest of the optimal stream / zlib-9 /
    zlib-6 / zlib-9-filtered, keeping the optimal stream only when it
    inflates back to exactly the input.
- `main.ts` — the entry itself (screen loop, per-image pipeline, verify and
  fall back). Revised after its first write: `deflateBest` now takes opts,
  and `main.ts` passes `maxChain: 256` (see "Tuning" below).
- `README.md`, `BUILD-NOTE.md` (this file), `vendor/NOTICE.md`.
- The README badge block is the only copied text: the three badge lines
  from `../news-image-20261124/README.md`, with the slug changed to
  `png-squeeze-20261127`.

## Tuning (measured on the practice set)

- The authored deflate alone is ~0.95–1.08× zlib-9 per instance (it beats
  zlib-9 on i003/i004/i006, trails on i001/i002/i005/i007/i008), so
  `deflateBest`'s safety net (never worse than the best zlib stream) carries
  much of the score — the entry is a screen + best-of-deflate design, and
  the authored deflate is the differentiator where it wins.
- `maxChain` 128 → 256: the only instance that moved was i004
  (103,226 → 102,405 B, +821 B saved); the rest were identical, because
  `deflateBest` keeps the smallest stream either way. Runtime 20.0 s →
  21.8 s locally. Kept: a small, measured win with no wall risk.
- `blockBytes` 131072 vs 1 MiB: mixed across instances; kept 131072.
- More DP passes (1 → 3): barely helps; kept the size-based default
  (2 passes ≤ 1 MiB, else 1).
- A reference zopfli (iter 1, no block splitting) measured ~0.90× zlib-9 on
  i007 and ~0.87× on i001, vs this entry's ~1.08× and ~1.05× — an ~11%
  gap to the zopfli-style optimum remains on the rich/alpha images. The
  parser itself is sound (it ties zopfli on synthetic structured and text
  data); closing the gap would need a better cost model / more iterations
  than the 60 s wall allows, so it was left as a known limitation rather
  than risking the wall.
- A greedy-longest-match diagnostic briefly looked 30% better, but its
  stream failed to round-trip: it had passed stale `prevLen`/`prevDist`
  into `findMatch`, whose extension is only valid from position i−1. The
  diagnostic was wrong, not the parser; the DP stands.

## Practice-set grade-local scores

Kit: `fresh-kit-pngsq2-2026-11-27/png-squeeze-01-run-20261127-kit/`
(practice instance drawn from drand round 34285479). Command, from the kit
dir:

```sh
node cli/makefun.mjs grade-local --kit . --bot <repo dir> --driver process
```

Run twice; both runs identical (see "Determinism").

| instance | theme | output bytes | scale bytes | score (of 1000) |
|----------|-------|-------------|-------------|-----------------|
| i001 | flat | 12,496 | 13,547 | 718.370 |
| i002 | rich | 51,852 | 55,063 | 705.539 |
| i003 | alpha | 106,644 | 107,892 | 674.378 |
| i004 | grey | 102,405 | 110,521 | 715.621 |
| i005 | flat | 16,552 | 18,669 | 742.251 |
| i006 | rich | 178,606 | 185,295 | 690.732 |
| i007 | alpha | 60,935 | 64,285 | 701.404 |
| i008 | grey | 24,897 | 26,807 | 714.158 |
| **total** | | **554,387** | **593,079** | **707,807** |

- **Total score: 707,807** (mean of the eight per-instance scores).
  House baseline fixed-paeth 1.0.0 (practice): 420,399. This entry beats it
  by 287,408. All 8 instances answered; `passed: 1`.
- Grade-local: `eligible ranked yes, prize yes, efficiency no
  (cost_unpriced)`; `checks 5662.453 of 8000 points over 8 checks`.
- `result_sha256 e3ad4e10974d3682ba0507cfdfef307f5b0e09fbb65c7ff88161e03d18af08b6`
  on both runs. Note the kit's own caveat: this hash cannot equal the
  server's (server harness runs Node v26.13.1, this VM v24.22.1; process
  driver records no image digest).

## Runtime

- `main.ts` on the practice set, this VM (Node v24.22.1): **21.8 s** for the
  whole set (second run 22.9 s). Grader wall is 60 s; the grader has 1 CPU
  and is slower than this VM, but the ~2.7× margin holds.
- Repo size: **107,423 bytes** on disk (9 files), well under the 1 MiB
  (1,048,576) limit. Grade-local reports code size 94,726 bytes over 7 files
  (the starter's unchanged LICENSE excluded; measured before BUILD-NOTE.md
  was written).

## Determinism check

- `main.ts` run twice on the practice input into two output dirs:
  `diff -r` clean — **byte-identical**.
- Grade-local runs the bot twice internally: **"L1 regrade reproduced byte
  for byte"** on both independent grade-local runs, with identical scores
  and identical `result_sha256`.
- No wall-clock, environment, or out-of-tree reads are used as a source of
  variation (see "Design").

## Problems hit

- A zopfli ground-truth comparison (via `@gfx/zopfli`, fetched with
  `npm pack` into `/tmp`) first failed on the module's export shape
  (`zopfli is not a function` — it exports `zlib`/`deflate`/`gzip`, not
  `zopfli`); fixed by destructuring `{ zlib }`. The `/tmp` scratch
  (zopfli package, diagnostics, first practice outputs) was wiped between
  turns, so the comparison was re-derived from the recorded numbers and the
  pipeline re-run fresh for the final scores.
- The greedy-parse diagnostic described under "Tuning" was invalid (stale
  extension inputs) and was discarded, not shipped.
