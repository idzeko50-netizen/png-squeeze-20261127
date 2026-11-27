# NOTICE — vendored code

This repository vendors two files from the competition kit itself
(make.fun's own files, given to every entrant), under the MIT licence
(`LICENSE`):

- `vendor/png.mjs` — PNG decoder, chunk writer, filters, CRC/Adler.
  Source: the kit's `program/generator/subject/png.mjs`.
  Copyright (c) 2026 make.fun. MIT.
- `vendor/scale.mjs` — colour-type/palette reduction (`analyse`,
  `transparentKey`, `formsOf`) and the adaptive filter search (`filtered`
  with minsum/pairs/brute, `screen`, `pngOfForm`, `scalePng`).
  Source: the kit's `program/generator/subject/scale.mjs`.
  Copyright (c) 2026 make.fun. MIT.

Both files are vendored byte-for-byte; the only change is that they live
under `vendor/`. Everything else in this repository — `main.ts` and
`deflate.mjs` — was authored in this session for this entry (see
`BUILD-NOTE.md`). The house baseline's `main.ts` was not copied; it was
read only to understand the rules.
