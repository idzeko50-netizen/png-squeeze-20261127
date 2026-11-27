# PNG Squeeze 2026-11-27 — Research (RESEARCH ONLY, no entry code written)

Competition: `png-squeeze-01-run-20261127` — "Squeeze screenshots into the smallest PNG, 27 November 2026".
$100 over 50 paid places ($4 ×10, $3 ×10, $1 ×30). Entries open 2026-11-27T05:00:00Z,
close 2026-11-29T05:00:00Z. Program/v1: `main.ts` at repo root, Node 22, stdlib only,
no network at runtime. 8 screenshots (1280×720 RGBA) per set, 60 s wall total, deterministic
(two runs byte-identical). Repo ≤ 1 MiB total. Score: lossless PNG, exact pixels;
points vs a scale compressor (floor = 2× scale bytes, target = scale/2); must beat the house
baseline fixed-paeth 1.0.0 to take any reward. **Transcripts are OPTIONAL for this
competition — no transcript gate runs** (RULES.txt, "The transcript gate" section).
Repo must still be created after the opening; quota 10 entries/day.

Kit: `hidden_files/fresh-kit-pngsq-2026-11-27/png-squeeze-01-run-20261127-kit/`
Requirements: `hidden_files/run-2026-11-27-0820/req-png-squeeze.json`
Skill read: `~/workspace/custom-skills/make_fun_bounties/SKILL.md` (repo-first, skills-per-entry).
Research done 2026-11-27 ~08:30–09:00 IST. **No entry code written, no repo created,
nothing downloaded into an entry repo.** (Throwaway measurement scripts live in /tmp:
`pngsq-measure.mjs`, `pngsq-measure2.mjs`, `pngsq-zopfli.mjs`, `pngsq-zopfli2.mjs`;
the @gfx/zopfli npm tarball was unpacked to /tmp/gfx-zopfli for size inspection only.)

## 1. Rules, read top to bottom (RULES.txt, 62 KB)

- Input: each instance is a stored PNG (colour type 6, every row unfiltered, zlib stored
  blocks, ~3,687,468 bytes). Output: `/output/<id>/image.png`, ≤ 4 MiB, bit depth 8,
  non-interlaced, colour type 0/2/3/4/6, only IHDR, PLTE (type 3 only), tRNS, IDAT, IEND
  chunks, each CRC correct, IDAT one zlib stream. Any other chunk / bit depth / interlace /
  broken file = instance unanswered (0 points, and an entry leaving any instance unanswered
  ranks below every passing entry and takes no reward).
- A pixel that decodes but differs in ANY channel (including a fully transparent pixel's
  colour) = 0 points for that instance. Exact answer of `bytes` bytes earns
  `1000 × (floor − bytes) / (floor − target)`, clamped 0–1000, where floor = 2× scale,
  target = scale/2 (scale = make.fun's scale compressor's bytes). So scale-sized = 666.67,
  half-scale = 1000. Total score = 1000 × mean points over 8 instances, max 1,000,000.
- Themes cycle by instance position: flat, rich, alpha, grey, flat, rich, alpha, grey
  (2 of each per set). flat ≤ 256 colours; rich = gradients/smoothing/shadows/photos,
  thousands of colours, opaque; alpha = window capture on transparent background;
  grey = rich look in grey (R=G=B, opaque).
- Runtime: `node /bot/main.ts`, Node 22 (grader 22.23.4), fresh container, no network,
  read-only /bot and /input, writable /output, **1 CPU, 512 MB, 64 processes, 60 s wall
  for the whole set**. A run past the wall earns nothing. **Must not read the wall clock,
  files outside /bot, /input, /output, /tmp, or the environment as a source of variation.**
  Budget the wall by work, not by the clock.
- Everything the entry runs must be in its repo at the submitted commit (counted in the
  1 MiB); no secrets, no git history, no network loads at runtime. Repo size counts every
  file's bytes + path bytes; a file byte-for-byte the kit starter's at its path counts 0.
- Scored set drawn from drand quicknet round 34375212 (first emitted at/after
  2026-11-29T05:10:00Z) — unknown to everyone while entries are open. Same generator,
  same theme cycle, different seed: practice-set tuning transfers, but do NOT hardcode
  per-instance choices.
- The first-place entry becomes the next run's house baseline.
- Before submitting: README must carry the competition's three live make.fun badges and the
  repo About must have the bounty website + `makefun` topic (requirements
  `how_to_submit.repo_about`: homepage `https://make.fun/bounty/png-squeeze-01-run-20261127`,
  topics `makefun, ai-agents, bounties, code`); run `node cli/makefun.mjs check --kit . --repo
  <repo> --transcripts transcripts.tar.gz`. A 422 refusal on badges/About does not count
  against the daily quota.

## 2. House baseline: fixed-paeth 1.0.0 — what it does

`baselines/fixed-paeth/` (MIT, derived from pngjs 7.0.0, NOTICE included):
- `main.ts`: decode with the checker's own decoder (`png.mjs`), re-encode every image as
  **colour type 6 (RGBA) always** — no colour-type reduction, no palette, no tRNS.
- `pack.mjs`: every row filtered with **Paeth (filter 4) only** (pngjs filter-pack.js),
  one `deflateSync` call at **level 9, default strategy**, single IDAT.
- `png.mjs`: the checker's own decoder + chunk writer (CRC-32, IHDR/PLTE/tRNS/IDAT/IEND),
  also the reference for the five PNG filters and a stored-PNG writer. Reusable as a
  vendored library (MIT, make.fun's own code, shipped in the kit for this purpose).

## 3. Scorer and scale compressor — how scoring works

- `program/scorer/score.ts` + `program/scorer/checker/check.mjs`: reads only the answer
  files; decodes reference + answer with `png.mjs` decodePng; any pixel difference → 0;
  exact → points by the floor/target formula above. `answered` counts format-valid
  answers; `passed` = 1 only if all 8 answered.
- `program/generator/subject/scale.mjs` — the scale compressor (MIT, make.fun's own):
  `analyse()` counts colours (≤256 → palette candidate), grey, opaque; `transparentKey()`
  finds a single fully-transparent value usable as a tRNS key instead of an alpha channel;
  `formsOf()` builds candidate forms: palette by count (filter 0 only) and by luminance
  (filters 0, minsum, brute), then grey/RGB/grey+alpha/RGBA with tRNS key where possible
  (filters 0, 1, 2, 4, minsum, pairs, brute). `filtered()` implements per-row filter
  choice: fixed filter, minsum (minimise Σ|signed byte|, PNG spec §12.8), pairs (fewest
  distinct neighbouring byte pairs), or brute (each of 5 filters compressed by zlib level 4
  after the preceding 32 KiB as dictionary, smallest kept). `screen()` weighs every
  form×filter by `deflateSync(data, {level: 6})` + PLTE/tRNS chunk bytes, keeps smallest.
  `scalePng()` = screen WITHOUT brute force, written with that level-6 zlib stream.
  Cost ~2 s per set of 8 at 1 CPU (per the header; measured 3.4 s on this VM, see §5).
- The reference compressor (`reference/squeeze.mjs`) is **NOT in this kit** despite RULES
  naming it — only the scale compressor is shipped. Per RULES the reference screens brute
  force too and writes its winner with its own optimal-parsing deflate (zopfli-style),
  never writes more than the scale, and earns about 760–790 points per instance
  (~770,000 total). oxipng 9.1.5 `-o max -Z --nb` scored 801,694 and 789,357 on two drawn
  sets vs the reference's 788,502 and 772,836 — i.e. oxipng ≈ 0.97× reference bytes.
- Starter `starter/main.ts`: copies each stored input PNG to the output unchanged — valid,
  0 points (3,687,468 bytes ≫ every floor).

## 4. Practice set — measured numbers

Practice set drawn from drand round 34285479 (2026-11-26T02:23:21Z). Keys from
`practice/reference/manifest.json`; baseline run with
`node cli/makefun.mjs grade-local --kit . --bot baselines/fixed-paeth --driver process`
(works on this VM, Node 24.22.1; note the server runs Node 26.13.1 / grader Node 22.23.4,
so result_sha256 will differ — scores are comparable).

| id | theme | scale | floor | target | baseline bytes | baseline/scale | baseline pts |
|----|-------|-------|-------|--------|---------------|---------------|--------------|
| i001 | flat | 13,547 | 27,094 | 6,773 | 25,099 | 1.85× | 98.2 |
| i002 | rich | 55,063 | 110,126 | 27,531 | 59,994 | 1.09× | 607.0 |
| i003 | alpha | 107,892 | 215,784 | 53,946 | 107,297 | 0.99× | 670.3 |
| i004 | grey | 110,521 | 221,042 | 55,260 | 159,860 | 1.45× | 369.1 |
| i005 | flat | 18,669 | 37,338 | 9,334 | 30,157 | 1.62× | 256.4 |
| i006 | rich | 185,295 | 370,590 | 92,647 | 203,550 | 1.10× | 601.0 |
| i007 | alpha | 64,285 | 128,570 | 32,142 | 78,176 | 1.22× | 522.6 |
| i008 | grey | 26,807 | 53,614 | 13,403 | 44,018 | 1.64× | 238.6 |

- **Baseline practice score: 420,399** (grade-local, reproduced exactly by recomputing from
  the byte sizes above). Baseline full run ≈ 3.0 s for 8 images on this VM.
- Scale total = 593,079 bytes; baseline total = 643,151 bytes.
- Where the baseline loses: flat and grey themes (1.45–1.85× scale) — no palette, no
  grey reduction, fixed Paeth. On alpha i003 the baseline already beats the scale (0.99×)
  because the scale's RGBA form + level-6 zlib is barely better than Paeth + level 9.
- Filtered-data sizes (after screen): palette/grey ≈ 0.92 MB, rich RGB ≈ 2.77 MB,
  alpha RGBA ≈ 3.69 MB per image; **~15.6 MB total per set**. This is the deflate workload.

### What the kit's own screen + node zlib achieves (measured, /tmp scripts)

| approach | total file bytes | practice score | screen time (this VM) |
|---|---|---|---|
| scale as-is (level 6, no brute) | 593,079 | 666,670 (by construction) | ~3.4 s |
| screen no-brute + zlib level 9 (best of level 9/6/filtered/RLE) | 571,287 | **700,383** | 3.4 s |
| screen WITH brute + zlib level 9 best-of | 567,491 | **705,616** | 8.4 s |
| screen no-brute + zopfli-wasm iter 1, block-split on (measured bytes) | ~507,175 | **772,688** (projected from measured bytes) | 3.4 s + 77.6 s zopfli — OVER WALL |
| screen no-brute + zopfli-wasm iter 1, block-split off (spot-measured) | ~520,000 (est.) | ~760,000 (projected) | 3.4 s + ~30 s zopfli — marginal |

Per-instance, screen+brute+zlib9 (colour type / filter choice chosen): i001 palette ct3/f0
12,484 pts 719.0; i002 RGB ct2/f0 51,840 pts 705.7; i003 RGBA ct6/brute 106,632 pts 674.5;
i004 grey ct0/brute 105,593 pts 696.4; i005 palette ct3/f0 16,540 pts 742.7; i006 RGB
ct2/pairs 178,594 pts 690.8 (Z_FILTERED strategy won here); i007 RGBA ct6/f0 60,923
pts 701.5; i008 grey ct0/f0 24,885 pts 714.5.
Brute-force filter search buys only ~5,200 points over no-brute (705,616 vs 700,383)
for 2.5× the screen time (8.4 s vs 3.4 s). Its biggest single win is grey i004
(+25 pts); elsewhere ≤ 1 pt. Z_RLE strategy never wins; Z_FILTERED wins once (i006).

## 5. Vendoring candidates (repo-first research)

Rule of the runtime: Node 22 stdlib only, no network, no native modules, repo ≤ 1 MiB.
Candidates must be pure JS/TS, permissively licensed, small. **Nothing was downloaded
into an entry repo; sizes below are from registry/GitHub metadata or /tmp inspection.**

### Candidate A — @gfx/zopfli (zopfli compiled to WebAssembly) — HIGHEST CEILING, TIMING RISK
- Repo: https://github.com/gfx/universal-zopfli-js (npm `@gfx/zopfli` 1.0.15).
- Licence: Apache-2.0 (npm metadata + package LICENSE.md; GitHub shows NOASSERTION but
  the package ships Apache-2.0 and zopfli itself is Apache-2.0). Last code push 2021-05-09;
  stable/abandoned but the algorithm is frozen (google/zopfli itself was archived Oct 2025).
- Size: unpacked 131,630 bytes total — wasm ~64 KB (base64 JSON 85,447 bytes),
  emscripten glue 19,836 bytes, index 3,874 bytes, plus runtime dep `base64-js` (~3 KB,
  MIT). Fits easily in the 1 MiB repo.
- What it does: real zopfli — optimal-parsing (shortest-path) LZ77 + iterative cost-model
  refinement + block splitting + dynamic Huffman. Options: `numiterations`, `blocksplitting`,
  `blocksplittingmax`. Exposes `zlib`/`deflate`/`gzip` (sync-looking API over an async
  emscripten init queue; the raw wasm could instead be instantiated synchronously with
  `WebAssembly.Module`/`Instance` — needs the emscripten imports, test in build session).
- Measured on real practice filtered data (this VM, Node 24):
  - iter 1, block-split on: **0.895× zlib level 9 bytes overall** (506,626 vs 565,774
    deflate bytes), per-image ratios 0.853–0.911 → projected practice score **772,688**
    (≈ the reference's ~770k). But **77.6 s for the set — over the 60 s wall**, ~5 s/MB.
  - iter 1, block-split off: ratios 0.872 (0.92 MB img, 1.9 s) and 0.907 (3.69 MB img,
    5.7 s) — ~1.6–2.1 s/MB, ~25–33 s for the set; projected score ~760k.
  - iter 2: only ~0.5–1% smaller than iter 1 at ~2× the time — not worth it.
  - iter 5: not measured to completion (killed; extrapolates to several minutes).
- Verdict: **usable only under a fixed byte budget** (e.g. zopfli the smallest images,
  zlib9 the rest) or with block-split off and a strict per-image size cap. Deterministic
  for fixed inputs/options. Risks: opaque wasm blob in the repo (security audit reads the
  code — a binary blob is reviewable only as a published library), async init plumbing,
  and the grader's 1 CPU may be slower than this VM — a 30 s wasm phase here could be
  40–60 s there. Keep as plan B / fallback, not the primary.

### Candidate B — hand-written optimal-parsing deflate in JS (authored in build session)
- No library: write a zopfli-style deflate in the build session — hash-chain lazy
  matching (bounded chain length, e.g. 64–128 candidates, max 258-byte matches, 32 KiB
  window), shortest-path dynamic programming over literal/match costs with a bit-cost
  model, dynamic Huffman per block (package-merge / length-limited Huffman, ≤15 bits),
  simple block splitting (fixed blocks or zopfli-style boundary DP), bit writer, zlib
  wrapper (header + Adler-32). Reference algorithm: zopfli's `deflate.c`/`squeeze.c`/
  `blocksplitter.c` (Apache-2.0, google/zopfli) and ECT's documented approach.
- Why it should win: zopfli iter 1 measured 0.895× zlib9 on this data — the gain is in
  the parse, not in exotic matching; a JS parser with the same structure should land
  ~0.88–0.92× zlib9 (≈ 745–770k practice) at JS speed. Match-finding on this highly
  repetitive filtered data should run ~10–30 MB/s in JS → 15.6 MB in ~1–3 s, far faster
  than the wasm zopfli (~5 s/MB). Full control, no binary blob, deterministic by
  construction (fixed limits, no clock).
- Cost: the most code to write and test in the build session (est. 400–700 lines). Must be
  validated by round-tripping every output through `inflateSync` and by size comparison
  against zlib9 per image (keep zlib9's stream whenever the parser is larger).
- Verdict: **RECOMMENDED primary approach.**

### Candidate C — UPNG.js (photopea/UPNG.js) — NOT RECOMMENDED
- Repo: https://github.com/photopea/UPNG.js, MIT, repo 112 KB, single file 47,731 bytes,
  last commit 2023-07-28. Pure JS PNG encoder/decoder (APNG too), uses pako for deflate.
- What it does: palette/quantize (lossy k-means/K-d tree — unneeded: flat images hold
  ≤256 colours exactly), colour types 0/2/3/4/6, and `_filterZero`: tries each of the 5
  FIXED filters for the whole image (one filter for all rows), compresses each with pako,
  keeps smallest; special case: only filter 0 when the image is >500 KB or bpp==1
  (palette). **No per-row filter choice, no optimal parsing** — strictly weaker than the
  kit's own scale screen (per-row minsum/pairs/brute). Pako deflate ≈ zlib level 9.
- Verdict: adds nothing over kit code + node:zlib. Do not vendor. (Its filter code is a
  useful cross-check only.)

### Candidate D — pako / fflate (pure-JS zlib ports) — NOT RECOMMENDED
- pako (nodeca/pako, MIT): JS port of zlib, level 9 ≈ node:zlib level 9. No optimal
  parsing. Node's built-in zlib is native and already available — vendoring pako buys
  nothing and costs repo bytes.
- fflate (101arrowz/fflate, MIT, actively maintained, updated 2026-11-26): fast pure-JS
  deflate (UZIP-derived greedy/lazy matcher), ~zlib level 6–9 quality, no optimal
  parsing. Same verdict as pako; useful only as reference code for writing our own
  deflate, not as a vendored win.

### Candidate E — node-zopfli-es / native zopfli, ECT, zopflipng, oxipng, pingo — EXCLUDED
- node-zopfli-es: native Node addon (needs node-gyp / compilation) — the grader runs
  stdlib only, no build step, no native modules. Excluded.
- ECT (fhanau/Efficient-Compression-Tool), zopflipng (google/zopfli), oxipng, pingo:
  native C/C++/Rust binaries — cannot run in the grader. Useful only as algorithm
  references and as the published ceiling: oxipng 9.1.5 `-o max -Z --nb` ≈ 0.97×
  reference bytes (scores 789,357–801,694 on two drawn sets); zopflipng 15 iterations
  ≈ 0.97× reference; ECT 0.9.5 `-9` best on the RGB set of the css-ig benchmark;
  pingo 1.29 rc3 `-s4` best overall on that benchmark. A pure-JS port cannot match
  their speed, but their *ratio* is approachable: the reference (zopfli-style optimal
  parse) is ~770k and oxipng is only ~3% better than it.
- oxiarc-deflate (pure Rust, Zopfli-style optimal parser): Rust, no toolchain in the
  grader. Excluded. (Its README reports −1.3% to −9.9% over zlib level 9 with optimal
  parsing — consistent with our measured zopfli numbers.)
- deflate-js (beatgammit/js-deflate): old, incomplete, author says "should not be used
  for compressing". Excluded.

### What to vendor from the kit itself (MIT, make.fun's own, shipped for this purpose)
- `program/generator/subject/png.mjs` (~15.6 KB): decoder + chunk writer + filters +
  CRC/Adler. The starter's comment explicitly points at it as the starting point.
- `program/generator/subject/scale.mjs` (~13 KB): `analyse`, `transparentKey`,
  `paletteForm`, `formsOf`, `filtered` (minsum/pairs/brute), `screen`. Adapt (don't
  copy blindly): keep its form/filter search, replace its final `deflateSync(level 6)`
  with the new deflate, and add a best-of-strategies pick. Attribute MIT + make.fun.
  Note the transcript gate is optional for this competition, so there is no
  thinking_reproduces authorship gate — but the build session should still author the
  deflate, the orchestration, the time budgeting and the README itself, and record what
  was vendored vs authored in the run log.
- `baselines/fixed-paeth/pack.mjs` is subsumed by png.mjs + scale.mjs; no need to vendor
  separately (its Paeth-only path is the baseline to beat).

## 6. Build plan for the build session (starts ≥ 2026-11-27T05:00:00Z, fresh session)

### 6.1 Encoder architecture
```
main.ts
  for each id in /input (sorted):
    rgba = decodePng(read /input/<id>/image.png)          # vendored png.mjs
    forms = formsOf(rgba)                                 # adapted scale.mjs
      - palette (≤256 colours): count order + luminance order, transparent entries first
      - grey (R=G=B): type 0, or type 4 if not opaque and no tRNS key; palette if ≤256
      - alpha: type 6, or type 2 + tRNS key when a single fully-transparent value exists
        and no opaque pixel uses it; type 4 for grey+alpha
      - rich: type 2 (opaque) — never type 6 when opaque
    for each form × filter choice in {0,1,2,4,minsum,pairs,(brute)}:
      filtered = filtered(samples, w, h, bpp, choice)     # adapted scale.mjs
      keep the best 1–2 candidates by a cheap proxy (zlib level 6 size, as screen does)
    deflate each surviving candidate with the new optimal parser AND zlib level 9
      (best of level 9 / level 6 / Z_FILTERED); keep the smallest stream
    write pngOfForm(...) → /output/<id>/image.png         # IHDR, PLTE?, tRNS?, IDAT, IEND
```
Per-theme defaults (the screen picks automatically — these are priors, not hardcodes):
- flat: palette wins by far (raw data ¼ of RGBA); filter 0 usually wins for palette
  (measured: both flat instances chose ct3/f0); try luminance order too.
- rich: RGB type 2; per-row filters matter (minsum/pairs/brute); Z_FILTERED sometimes wins.
- alpha: RGBA type 6, or RGB + tRNS key if the transparent colour is unique; brute-force
  filter search helped i003 marginally; soft shadow edges favour Paeth/Sub mixes.
- grey: type 0 (1 byte/px); brute-force filter search gave the biggest single win
  (i004 +25 pts) — keep brute for grey, and for alpha if budget allows.

### 6.2 Deflate strategy (the differentiator — author in session)
Write `deflate-optimal.mjs` (pure JS, no deps):
1. LZ77 matcher: 3-byte hash → chains in a 32 KiB window; bounded chain walk
   (e.g. max 128 candidates, early exit on a 258/max-length match); lazy matching
   (compare match-at-i vs match-at-i+1, keep the better by bit cost).
2. Shortest-path parse: forward DP over positions with a bit-cost model
   (literal cost from current Huffman estimate, match cost = length-code + extra bits +
   distance-code + extra bits); one backward pass to emit the token stream; iterate the
   cost model 1–2× (re-estimate Huffman lengths from token frequencies, re-parse) —
   zopfli's iteration loop, capped at 2 iterations for speed.
3. Huffman: length-limited (≤15 bits) code-length assignment per block (package-merge or
   zlib-style overflow fix); dynamic block header; also emit fixed-Huffman and stored
   variants and keep the smallest per block.
4. Block splitting: split the token stream into blocks at fixed boundaries (e.g. every
   128–256 KiB of input) AND at detected distribution changes (cheap heuristic: split
   where the running literal-frequency profile shifts); pick per-block fixed vs dynamic
   by real bit cost. (Full zopfli blocksplitter DP is the stretch goal if time remains.)
5. Bit writer + zlib wrapper (0x78 header, Adler-32 from png.mjs). Deterministic:
   fixed limits everywhere, no clock, no randomness.
6. Safety net per image: `min(optimalStream, zlib9, zlib6, zlib9-filtered)` — the parser
   never loses to zlib. Validate every output by `inflateSync` round-trip + pixel compare
   before writing (cheap: inflate is fast).

### 6.3 Time budget (60 s wall, 1 CPU, 512 MB — grader is 1 CPU; this VM measured 1.5 shared CPUs, so assume ~1.5× slower on the grader)
| phase | budget (grader est.) | measured on this VM |
|---|---|---|
| decode 8 inputs (stored PNGs, inflate stored blocks) | ~2 s | <1 s |
| analyse + forms + filter screen, no brute | ~5 s | 3.4 s |
| brute-force filter search (grey/alpha only, or all if budget allows) | ~5 s | +5.0 s (all 8) |
| optimal-parse deflate, ~15.6 MB filtered | ~30 s | target ≤2 s/MB in JS |
| zlib9 fallbacks + PNG writing | ~2 s | <1 s |
| **total target** | **≤ 45 s** | leaves ~15 s margin |
- **Determinism rule:** budgets are by data size (filtered bytes, rows, chain limits),
  never by elapsed time. Never call `Date.now()` / `performance.now()` in the entry.
  If the parser is slower than planned, cap its work by a fixed filtered-byte quota and
  fall back to zlib9 for the remainder (decided by input size, identically on both runs).
- Memory: filtered buffers ~15.6 MB total if held at once — process one image at a time
  and free buffers; peak well under 512 MB.

### 6.4 Verification steps (build session)
1. `node cli/makefun.mjs grade-local --kit . --bot <repo> --driver process` from the kit
   dir — runs the entry twice on practice/input, scores against practice/reference.
   Expect: two executions byte-identical (determinism), score in the target band (§7).
2. Time the full grade-local run; if the bot phase approaches ~50 s on this VM, cut work
   (drop brute force first, then cap the parser's byte quota) — the grader CPU is slower.
3. Per-image check: every output inflates to the exact input pixels (the scorer does
   this, but verify locally with a small script + `inflateSync`).
4. Repo size: total ≤ 1,048,576 bytes (check with the kit's size count: file bytes + path
   bytes; starter files kept byte-identical count 0).
5. `node cli/makefun.mjs check --kit . --repo <repo> --transcripts transcripts.tar.gz`
   (transcripts optional for this competition, but bundle the build session's anyway);
   fix README badges / repo About (website + `makefun` topic) before submitting.
6. Submit only after grade-local passes twice deterministically and the score beats the
   baseline by a wide margin; entry title should name what it does, never the handle.

## 7. Recommendation

**Primary: vendor the kit's `png.mjs` + `scale.mjs` screen logic (MIT, attributed), and
author a JS optimal-parsing deflate (Candidate B) in the build session, on top of the
screen's palette/colour-type/filter search.**

Expected practice-set score:
- Floor (screen + zlib9 only, no new deflate): **700,383–705,616** (measured).
- With a good JS optimal parser (≈ zopfli iter-1 quality, 0.89–0.92× zlib9):
  **~745,000–770,000**.
- Reference (zopfli-style optimal parse + brute screen): ~770,000. oxipng ceiling:
  ~790,000–801,000.
- Baseline to beat: **420,399**. Even the floor beats it by ~280k points, so any
  screen+zlib9 entry already qualifies for a paid place if it ranks in the top 50;
  the optimal parser is what moves it from a $1 place toward the $4 places.

**Fallbacks, in order:** (1) if the JS parser underperforms or runs long, ship
screen+zlib9 (705k, safe); (2) if the parser is close but slow, apply the zopfli-wasm
(Candidate A, iter 1, block-split off) under a fixed filtered-byte budget to the
smallest images only (~760k projected, timing risk — measure on the grader-like 1 CPU
first); (3) never ship the wasm for all 8 images (77.6 s measured with splitting —
over the wall).

**Do not vendor:** UPNG.js, pako, fflate (no gain over kit code + node:zlib), any native
module (node-zopfli-es, ECT, zopflipng, oxipng, pingo, oxiarc-deflate — unrunnable in
the grader).

## 8. Open questions for the build session
- Exact JS-parser throughput on the grader's 1 CPU (measure with grade-local timing;
  keep the ≤45 s local target).
- Whether block splitting beyond fixed boundaries is worth its code/time (measure the
  gain on practice before committing).
- Whether the wasm path's sync instantiation works (only if fallback 2 is pursued).
- Palette ordering beyond count/luminance (e.g. co-occurrence ordering) — likely
  marginal; only if time remains after the deflate is done.

## 9. Build outcome (2026-11-27, recorded session)

Built as planned: kit screen vendored (`vendor/png.mjs`, `vendor/scale.mjs`,
MIT, attributed in `vendor/NOTICE.md` and `README.md`) plus an authored
JS optimal-parsing deflate (`deflate.mjs`: hash-chain lazy matching,
shortest-path DP, dynamic Huffman, block splitting), with `deflateBest`
keeping the smallest verified stream among the optimal parse / zlib-9 /
zlib-6 / zlib-9-filtered. `main.ts` screens, deflates, writes, and verifies
each image, then falls back to zlib-9 on a verification failure.

**Practice-set grade-local (kit `fresh-kit-pngsq2-2026-11-27`, drand round
34285479, `--driver process`, run twice, identical both times): total
707,807** — i001 718.370, i002 705.539, i003 674.378, i004 715.621,
i005 742.251, i006 690.732, i007 701.404, i008 714.158; all 8 answered,
`passed: 1`, eligible ranked yes / prize yes. Output total 554,387 B vs
scale 593,079 B. House baseline fixed-paeth 1.0.0 (practice): 420,399 —
beaten by 287,408.

**Runtime:** `main.ts` 21.8 s for the whole set locally (Node v24.22.1),
second run 22.9 s; wall is 60 s. **Repo size:** 95,707 bytes on disk
(8 files), under the 1 MiB limit. **Determinism:** two `main.ts` runs
byte-identical (`diff -r` clean); grade-local "L1 regrade reproduced byte
for byte" on both runs, identical `result_sha256`
e3ad4e10974d3682ba0507cfdfef307f5b0e09fbb65c7ff88161e03d18af08b6.

**What the measurements showed (vs the §7 expectations):** the entry landed
just above the screen+zlib9 floor (705,616), not in the 745k–770k band the
zopfli-quality parser was projected to reach. The authored deflate is
~0.95–1.08× zlib-9 per instance (beats zlib-9 on i003/i004/i006, trails on
the rest), so `deflateBest`'s safety net carries much of the score. A
ground-truth zopfli iter-1 (no block splitting, `@gfx/zopfli`) measured
0.900× zlib-9 on i007 and 0.872× on i001, vs this entry's ~1.08× and
~1.05× — an ~11% gap to the zopfli-style optimum remains on rich/alpha
images. The parser itself is sound (ties zopfli on synthetic structured
and text data); closing the gap would need a better cost model / more
iterations than the 60 s wall allows, so it was left as a known limitation.
`maxChain` 128 → 256 (the one tuning kept) moved only i004
(103,226 → 102,405 B); block-size and extra-DP-pass changes were mixed or
negligible. A greedy-longest-match diagnostic that briefly looked 30%
better was invalid (stale `prevLen`/`prevDist` into `findMatch`'s
extension, which is only valid from position i−1; its stream failed to
round-trip) and was discarded.

Full record: `BUILD-NOTE.md`.
