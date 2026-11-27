// deflate.mjs — an optimal-parsing DEFLATE compressor, authored in this session.
//
// Pure JavaScript, no dependencies beyond node:zlib (used only to weigh the
// safety-net candidates and to verify this compressor's own output by
// round-trip; the stream this file emits is built entirely here).
//
// What it does, in the manner of zopfli (google/zopfli, Apache-2.0 — the
// algorithm is re-implemented here from the DEFLATE spec, RFC 1951, not
// copied from it):
//   1. a lazy-matching pass over the input, only to seed the first bit-cost
//      model from real token frequencies;
//   2. a shortest-path (dynamic programming) parse over every position, with
//      a hash-chain LZ77 matcher (32 KiB window, bounded chain walk, match
//      extension from the previous position) and a bit-cost model from the
//      current Huffman lengths; the model is re-estimated from the parse and
//      the parse is repeated (2 passes for small inputs, 1 for large ones —
//      decided by input size, never by the clock);
//   3. the token stream is split into blocks of at most BLOCK_BYTES input
//      bytes; each block is written with the smaller of a dynamic-Huffman
//      block and a fixed-Huffman block (a stored block wins only if both
//      Huffman forms are larger than the raw bytes);
//   4. the stream is wrapped as zlib (header 0x78 0x9c, Adler-32 trailer).
//
// Deterministic by construction: every limit is fixed, no clock, no
// randomness, no environment read. The same input bytes always produce the
// same output bytes.
//
// Safety net: deflateBest() also weighs node:zlib level 9 / level 6 /
// level-9-with-Z_FILTERED streams of the same data and keeps the smallest
// verified stream, so this compressor never loses to zlib on any image.

import { constants, deflateSync, inflateSync } from 'node:zlib';

// ---------------------------------------------------------------------------
// DEFLATE tables (RFC 1951)
// ---------------------------------------------------------------------------

// Length codes 257..285: base length and extra bits.
const LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
// Distance codes 0..29: base distance and extra bits.
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
// Order in which the code-length code's lengths are written in a dynamic header.
const CL_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
// Fixed-Huffman literal/length code lengths (RFC 1951 section 3.2.6).
const FIXED_LIT_LEN = new Int32Array(288);
for (let i = 0; i < 144; i++) FIXED_LIT_LEN[i] = 8;
for (let i = 144; i < 256; i++) FIXED_LIT_LEN[i] = 9;
for (let i = 256; i < 280; i++) FIXED_LIT_LEN[i] = 7;
for (let i = 280; i < 288; i++) FIXED_LIT_LEN[i] = 8;
const FIXED_DIST_LEN = new Int32Array(30).fill(5);

// Length symbol for a match length 3..258 (index into LEN_BASE is symbol-257).
const LEN_CODE = new Int32Array(259);
for (let s = 0; s < 29; s++) {
  const hi = s === 28 ? 258 : LEN_BASE[s + 1] - 1;
  for (let l = LEN_BASE[s]; l <= hi; l++) LEN_CODE[l] = 257 + s;
}
// Distance symbol for a distance 1..32768.
const DIST_CODE = new Int32Array(32769);
for (let s = 0; s < 30; s++) {
  const hi = s === 29 ? 32768 : DIST_BASE[s + 1] - 1;
  for (let d = DIST_BASE[s]; d <= hi; d++) DIST_CODE[d] = s;
}
// Within one length-code range the bit cost is constant, so a shortest-path
// parse only ever needs the longest length of each range it can reach:
// the range maxima, in increasing order. It also always needs the match's
// own length: a match cut short (by a row end, a phase change) ends at a
// length that is no range maximum, and taking exactly that length is what
// lets the parse land on the boundary the match ends at.
const LEN_RANGE_MAX = [3, 4, 5, 6, 7, 8, 9, 10, 12, 14, 16, 18, 22, 26, 30, 34, 42, 50, 58, 66, 82, 98, 114, 130, 162, 194, 226, 257, 258];
// CANDS[len] = the range maxima <= len, plus len itself.
const CANDS = new Array(259);
for (let l = 3; l <= 258; l++) {
  const c = [];
  for (let k = 0; k < LEN_RANGE_MAX.length; k++) {
    if (LEN_RANGE_MAX[k] > l) break;
    c.push(LEN_RANGE_MAX[k]);
  }
  if (c[c.length - 1] !== l) c.push(l);
  CANDS[l] = c;
}

// ---------------------------------------------------------------------------
// Huffman code lengths and canonical codes
// ---------------------------------------------------------------------------

// Length-limited Huffman code lengths for `freq` (Int32Array, 0 = unused),
// each length at most `maxBits`. A plain Huffman tree is built first; if a
// length comes out over the limit it is clamped to the limit and the Kraft
// sum is then restored by lengthening the cheapest codes (least
// frequency-per-Kraft), which keeps the code valid and near-optimal.
export function huffmanLengths(freq, maxBits) {
  const n = freq.length;
  const len = new Int32Array(n);
  const used = [];
  for (let i = 0; i < n; i++) if (freq[i] > 0) used.push(i);
  if (used.length === 0) return len;
  if (used.length === 1) {
    len[used[0]] = 1;
    return len;
  }
  const m = used.length;
  // Node pool: leaves 0..m-1, internal nodes m... Each internal node has two
  // children; depths are read off by walking from the root.
  const nodeFreq = new Float64Array(2 * m);
  const nodeLeft = new Int32Array(2 * m).fill(-1);
  const nodeRight = new Int32Array(2 * m).fill(-1);
  const nodeSym = new Int32Array(2 * m).fill(-1);
  for (let i = 0; i < m; i++) {
    nodeFreq[i] = freq[used[i]];
    nodeSym[i] = used[i];
  }
  let active = new Int32Array(m);
  for (let i = 0; i < m; i++) active[i] = i;
  let activeLen = m;
  let next = m;
  while (activeLen > 1) {
    // Two smallest frequencies; ties broken by the smaller node index, so
    // the result is deterministic.
    let i1 = -1;
    let i2 = -1;
    for (let k = 0; k < activeLen; k++) {
      const idx = active[k];
      if (i1 === -1 || nodeFreq[idx] < nodeFreq[i1] || (nodeFreq[idx] === nodeFreq[i1] && idx < i1)) {
        i2 = i1;
        i1 = idx;
      } else if (i2 === -1 || nodeFreq[idx] < nodeFreq[i2] || (nodeFreq[idx] === nodeFreq[i2] && idx < i2)) {
        i2 = idx;
      }
    }
    nodeFreq[next] = nodeFreq[i1] + nodeFreq[i2];
    nodeLeft[next] = i1;
    nodeRight[next] = i2;
    // Remove i1 and i2 from the active list, append next.
    let w = 0;
    for (let k = 0; k < activeLen; k++) {
      if (active[k] !== i1 && active[k] !== i2) active[w++] = active[k];
    }
    active[w++] = next;
    activeLen = w;
    next++;
  }
  const root = active[0];
  // Depths by an explicit stack walk.
  const stack = [root];
  const depth = new Int32Array(2 * m);
  depth[root] = 0;
  while (stack.length > 0) {
    const node = stack.pop();
    const d = depth[node] + 1;
    const l = nodeLeft[node];
    const r = nodeRight[node];
    if (l !== -1) {
      if (nodeSym[l] !== -1) len[nodeSym[l]] = d;
      else {
        depth[l] = d;
        stack.push(l);
      }
    }
    if (r !== -1) {
      if (nodeSym[r] !== -1) len[nodeSym[r]] = d;
      else {
        depth[r] = d;
        stack.push(r);
      }
    }
  }
  // Length limiting: clamp, then restore Kraft <= 1 by lengthening codes.
  let maxLen = 0;
  for (let i = 0; i < m; i++) if (len[used[i]] > maxLen) maxLen = len[used[i]];
  if (maxLen > maxBits) {
    for (let i = 0; i < m; i++) if (len[used[i]] > maxBits) len[used[i]] = maxBits;
    // Kraft sum in fixed point: kraft = sum 2^(20 - L); valid iff <= 2^20.
    let kraft = 0;
    for (let i = 0; i < m; i++) kraft += 1 << (20 - len[used[i]]);
    const LIMIT = 1 << 20;
    while (kraft > LIMIT) {
      // Lengthen the code whose cost per Kraft gained is smallest:
      // cost increase freq, Kraft decrease 2^(19 - L).
      let bestSym = -1;
      let bestRatio = Infinity;
      for (let i = 0; i < m; i++) {
        const s = used[i];
        const L = len[s];
        if (L >= maxBits) continue;
        const ratio = freq[s] * (1 << (L + 1));
        if (ratio < bestRatio) {
          bestRatio = ratio;
          bestSym = s;
        }
      }
      if (bestSym === -1) break; // cannot happen while kraft > 1 (see below)
      kraft -= 1 << (19 - len[bestSym]);
      len[bestSym]++;
    }
  }
  return len;
}

// Canonical Huffman codes for `lengths` (Int32Array, 0 = unused).
export function buildCodes(lengths) {
  const n = lengths.length;
  let maxLen = 0;
  for (let i = 0; i < n; i++) if (lengths[i] > maxLen) maxLen = lengths[i];
  const blCount = new Int32Array(maxLen + 1);
  for (let i = 0; i < n; i++) if (lengths[i] > 0) blCount[lengths[i]]++;
  const nextCode = new Int32Array(maxLen + 1);
  let code = 0;
  for (let b = 1; b <= maxLen; b++) {
    code = (code + blCount[b - 1]) << 1;
    nextCode[b] = code;
  }
  const codes = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const l = lengths[i];
    if (l > 0) codes[i] = nextCode[l]++;
  }
  return codes;
}

// ---------------------------------------------------------------------------
// Bit writer (LSB-first, as DEFLATE requires)
// ---------------------------------------------------------------------------

class BitWriter {
  constructor(capacity) {
    this.buf = new Uint8Array(Math.max(64, capacity));
    this.pos = 0;
    this.bitBuf = 0;
    this.bitLen = 0;
  }
  ensure(extra) {
    if (this.pos + extra + 8 > this.buf.length) {
      const next = new Uint8Array(Math.max(this.buf.length * 2, this.pos + extra + 8));
      next.set(this.buf.subarray(0, this.pos));
      this.buf = next;
    }
  }
  writeBits(value, len) {
    if (len === 0) return;
    this.ensure(4);
    this.bitBuf |= (value & ((1 << len) - 1)) << this.bitLen;
    this.bitLen += len;
    while (this.bitLen >= 8) {
      this.buf[this.pos++] = this.bitBuf & 0xff;
      this.bitBuf >>>= 8;
      this.bitLen -= 8;
    }
  }
  // Write a Huffman code. DEFLATE packs a code starting with its most
  // significant bit, while the bit buffer accumulates least-significant-bit
  // first, so the code's bits are reversed before they go in.
  writeCode(code, len) {
    let rev = 0;
    for (let b = 0; b < len; b++) rev = (rev << 1) | ((code >>> b) & 1);
    this.writeBits(rev, len);
  }
  alignToByte() {
    if (this.bitLen > 0) {
      this.ensure(1);
      this.buf[this.pos++] = this.bitBuf & 0xff;
      this.bitBuf = 0;
      this.bitLen = 0;
    }
  }
  writeBytes(bytes) {
    this.ensure(bytes.length);
    this.buf.set(bytes, this.pos);
    this.pos += bytes.length;
  }
  // Number of bits written so far (including the partial byte).
  bitLength() {
    return this.pos * 8 + this.bitLen;
  }
  bytes() {
    this.alignToByte();
    return this.buf.subarray(0, this.pos);
  }
}

// ---------------------------------------------------------------------------
// Block emission
// ---------------------------------------------------------------------------

// Run-length encode the combined literal/length + distance code lengths for
// a dynamic header. Each entry is [symbol, extraValue, extraBits].
function rleLengths(lengths) {
  const out = [];
  const n = lengths.length;
  let i = 0;
  while (i < n) {
    const v = lengths[i];
    let run = 1;
    while (i + run < n && lengths[i + run] === v) run++;
    if (v === 0) {
      let r = run;
      while (r >= 11) {
        const take = Math.min(r, 138);
        out.push([18, take - 11, 7]);
        r -= take;
      }
      if (r >= 3) {
        out.push([17, r - 3, 3]);
        r = 0;
      }
      while (r-- > 0) out.push([0, 0, 0]);
    } else {
      out.push([v, 0, 0]);
      let r = run - 1;
      while (r >= 3) {
        const take = Math.min(r, 6);
        out.push([16, take - 3, 2]);
        r -= take;
      }
      while (r-- > 0) out.push([v, 0, 0]);
    }
    i += run;
  }
  return out;
}

// Bit cost of a token range [from, to) under given literal/length and
// distance code lengths, including the end-of-block symbol.
function tokenBits(tLen, tVal, from, to, litLen, distLen) {
  let bits = 0;
  for (let t = from; t < to; t++) {
    if (tLen[t] === 1) {
      bits += litLen[tVal[t]];
    } else {
      const L = tLen[t];
      const sym = LEN_CODE[L];
      bits += litLen[sym] + LEN_EXTRA[sym - 257];
      const d = tVal[t];
      const dsym = DIST_CODE[d];
      bits += distLen[dsym] + DIST_EXTRA[dsym];
    }
  }
  bits += litLen[256]; // end of block
  return bits;
}

// Emit one block of tokens [from, to) covering `inputBytes` input bytes.
// Returns the number of bits the emitted block took.
function emitBlock(w, tLen, tVal, from, to, inputBytes, isLast, rawData, rawFrom) {
  // Frequencies of this block's tokens.
  const litFreq = new Int32Array(288);
  const distFreq = new Int32Array(30);
  for (let t = from; t < to; t++) {
    if (tLen[t] === 1) litFreq[tVal[t]]++;
    else {
      litFreq[LEN_CODE[tLen[t]]]++;
      distFreq[DIST_CODE[tVal[t]]]++;
    }
  }
  litFreq[256] = 1; // end of block, always emitted
  let litCount = 257;
  for (let s = 287; s >= 257; s--) {
    if (litFreq[s] > 0) {
      litCount = s + 1;
      break;
    }
  }
  let distCount = 1;
  for (let s = 29; s >= 0; s--) {
    if (distFreq[s] > 0) {
      distCount = s + 1;
      break;
    }
  }
  const litLen = huffmanLengths(litFreq, 15);
  // A distance alphabet with no match at all still needs one code.
  let distLen;
  let distUsed = false;
  for (let s = 0; s < 30; s++) if (distFreq[s] > 0) distUsed = true;
  if (!distUsed) {
    distLen = new Int32Array(30);
    distLen[0] = 1;
  } else {
    distLen = huffmanLengths(distFreq, 15);
  }
  const litCode = buildCodes(litLen);
  const distCode = buildCodes(distLen);
  const fixedLitCode = buildCodes(FIXED_LIT_LEN);
  const fixedDistCode = buildCodes(FIXED_DIST_LEN);

  // Exact bit costs of the three forms.
  const dynDataBits = tokenBits(tLen, tVal, from, to, litLen, distLen);
  const fixedDataBits = tokenBits(tLen, tVal, from, to, FIXED_LIT_LEN, FIXED_DIST_LEN);
  // Dynamic header cost: 3 (BFINAL+BTYPE) + 5 + 5 + 4 + 3*HCLEN + RLE bits.
  const allLengths = new Int32Array(litCount + distCount);
  allLengths.set(litLen.subarray(0, litCount), 0);
  allLengths.set(distLen.subarray(0, distCount), litCount);
  const rle = rleLengths(allLengths);
  const clFreq = new Int32Array(19);
  for (let k = 0; k < rle.length; k++) clFreq[rle[k][0]]++;
  const clLen = huffmanLengths(clFreq, 7);
  let hclen = 4;
  for (let k = 18; k >= 4; k--) {
    if (clLen[CL_ORDER[k]] > 0) {
      hclen = k + 1;
      break;
    }
  }
  let rleBits = 0;
  for (let k = 0; k < rle.length; k++) rleBits += clLen[rle[k][0]] + rle[k][2];
  const dynTotal = 3 + 5 + 5 + 4 + 3 * hclen + rleBits + dynDataBits;
  const fixedTotal = 3 + fixedDataBits;
  // Stored: 3 header bits, pad to a byte, then 32 bits per 65535-byte chunk.
  const chunks = Math.max(1, Math.ceil(inputBytes / 65535));
  const storedTotal = 8 + chunks * 32 + inputBytes * 8;

  if (storedTotal <= dynTotal && storedTotal <= fixedTotal) {
    // Stored block.
    w.writeBits(isLast ? 1 : 0, 1);
    w.writeBits(0, 2);
    w.alignToByte();
    let at = rawFrom;
    let left = inputBytes;
    while (left > 0 || (inputBytes === 0 && at === rawFrom)) {
      const take = Math.min(left, 65535);
      const last = take === left;
      w.ensure(5 + take);
      w.buf[w.pos++] = last ? 1 : 0;
      w.buf[w.pos++] = take & 0xff;
      w.buf[w.pos++] = (take >>> 8) & 0xff;
      w.buf[w.pos++] = ~take & 0xff;
      w.buf[w.pos++] = (~take >>> 8) & 0xff;
      if (take > 0) {
        w.buf.set(rawData.subarray(at, at + take), w.pos);
        w.pos += take;
      }
      at += take;
      left -= take;
      if (inputBytes === 0) break;
    }
    return storedTotal;
  }

  const useDynamic = dynTotal <= fixedTotal;
  w.writeBits(isLast ? 1 : 0, 1);
  if (useDynamic) {
    w.writeBits(2, 2);
    w.writeBits(litCount - 257, 5);
    w.writeBits(distCount - 1, 5);
    w.writeBits(hclen - 4, 4);
    const clCode = buildCodes(clLen);
    for (let k = 0; k < hclen; k++) w.writeBits(clLen[CL_ORDER[k]], 3);
    for (let k = 0; k < rle.length; k++) {
      const [sym, extra, extraBits] = rle[k];
      w.writeCode(clCode[sym], clLen[sym]);
      if (extraBits > 0) w.writeBits(extra, extraBits);
    }
    for (let t = from; t < to; t++) {
      if (tLen[t] === 1) {
        w.writeCode(litCode[tVal[t]], litLen[tVal[t]]);
      } else {
        const L = tLen[t];
        const sym = LEN_CODE[L];
        w.writeCode(litCode[sym], litLen[sym]);
        if (LEN_EXTRA[sym - 257] > 0) w.writeBits(L - LEN_BASE[sym - 257], LEN_EXTRA[sym - 257]);
        const d = tVal[t];
        const dsym = DIST_CODE[d];
        w.writeCode(distCode[dsym], distLen[dsym]);
        if (DIST_EXTRA[dsym] > 0) w.writeBits(d - DIST_BASE[dsym], DIST_EXTRA[dsym]);
      }
    }
    w.writeCode(litCode[256], litLen[256]);
    return dynTotal;
  }
  w.writeBits(1, 2);
  for (let t = from; t < to; t++) {
    if (tLen[t] === 1) {
      w.writeCode(fixedLitCode[tVal[t]], FIXED_LIT_LEN[tVal[t]]);
    } else {
      const L = tLen[t];
      const sym = LEN_CODE[L];
      w.writeCode(fixedLitCode[sym], FIXED_LIT_LEN[sym]);
      if (LEN_EXTRA[sym - 257] > 0) w.writeBits(L - LEN_BASE[sym - 257], LEN_EXTRA[sym - 257]);
      const d = tVal[t];
      const dsym = DIST_CODE[d];
      w.writeCode(fixedDistCode[dsym], FIXED_DIST_LEN[dsym]);
      if (DIST_EXTRA[dsym] > 0) w.writeBits(d - DIST_BASE[dsym], DIST_EXTRA[dsym]);
    }
  }
  w.writeCode(fixedLitCode[256], FIXED_LIT_LEN[256]);
  return fixedTotal;
}

// ---------------------------------------------------------------------------
// LZ77 matching: hash chains over a 32 KiB window
// ---------------------------------------------------------------------------

const HASH_BITS = 15;
const HASH_SIZE = 1 << HASH_BITS;
const HASH_MASK = HASH_SIZE - 1;
const WINDOW = 32768;
const MAX_MATCH = 258;
const MIN_MATCH = 3;

function hash3(data, i) {
  return ((data[i] << 10) ^ (data[i + 1] << 5) ^ data[i + 2]) & HASH_MASK;
}

function insertPos(data, i, head, prev) {
  const h = hash3(data, i);
  prev[i] = head[h];
  head[h] = i;
}

// Longest match at position `i`, searching the hash chain of i's first three
// bytes. `prevLen`/`prevDist` is the match found at position i-1: the same
// distance usually still matches at i with one byte less, which is checked
// first and extended — that fast path is what keeps this quick on the long
// runs screenshot data holds. `maxChain` bounds the chain walk. Returns
// [length, distance]; length 0 when no match of 3 or more exists.
//
// Among matches of the longest length the smallest distance is kept: a
// match's bit cost grows with its distance, so a maximal match found by the
// extension at a far distance is still improved on by a maximal match the
// chain holds nearer (the chain is walked in increasing distance order).
// The extension reaching the length cap therefore does not return at once —
// a few chain candidates are still tried for the same length nearer.
export function findMatch(data, i, head, prev, maxChain, prevLen, prevDist) {
  const n = data.length;
  const maxLen = Math.min(MAX_MATCH, n - i);
  if (maxLen < MIN_MATCH) return [0, 0];
  let bestLen = 0;
  let bestDist = 0;
  let chainLimit = maxChain;
  if (prevLen >= 4 && prevDist > 0) {
    const d = prevDist;
    if (data[i] === data[i - d]) {
      let len = prevLen - 1;
      while (len < maxLen && data[i + len] === data[i - d + len]) len++;
      bestLen = len;
      bestDist = d;
      if (len >= maxLen) chainLimit = 16;
      else if (len >= 32) chainLimit = 8;
      else if (len >= 16) chainLimit = 32;
    }
  }
  const h = hash3(data, i);
  let cand = head[h];
  const limit = i - WINDOW;
  let chain = 0;
  while (cand >= 0 && cand >= limit && chain < chainLimit) {
    chain++;
    if (bestLen >= maxLen) {
      // Only a maximal match at a smaller distance can improve this.
      if (i - cand < bestDist && data[cand + maxLen - 1] === data[i + maxLen - 1] && data[cand] === data[i] && data[cand + 1] === data[i + 1] && data[cand + 2] === data[i + 2]) {
        let len = 3;
        while (len < maxLen && data[cand + len] === data[i + len]) len++;
        if (len >= maxLen) {
          bestDist = i - cand;
          break;
        }
      }
    } else if (bestLen <= 2 || data[cand + bestLen] === data[i + bestLen]) {
      // Quick reject: a candidate that cannot beat the best length need not
      // be compared in full — its byte at the best length already differs.
      if (data[cand] === data[i] && data[cand + 1] === data[i + 1] && data[cand + 2] === data[i + 2]) {
        let len = 3;
        while (len < maxLen && data[cand + len] === data[i + len]) len++;
        if (len > bestLen) {
          bestLen = len;
          bestDist = i - cand;
          if (len >= maxLen) break;
          if (len >= 64) chainLimit = Math.min(chainLimit, 16);
        }
      }
    }
    cand = prev[cand];
  }
  return [bestLen, bestDist];
}

// One lazy-matching pass over the data, counting only literal/length and
// distance frequencies. The match search runs only at token starts (a match
// jumps over its whole length), so this pass is cheap; its frequencies seed
// the first bit-cost model for the shortest-path parse.
export function lazyFrequencies(data, maxChain) {
  const n = data.length;
  const head = new Int32Array(HASH_SIZE).fill(-1);
  const prev = new Int32Array(n).fill(-1);
  const litFreq = new Int32Array(288);
  const distFreq = new Int32Array(30);
  let pos = 0;
  while (pos < n) {
    const [len, dist] = findMatch(data, pos, head, prev, maxChain, 0, 0);
    if (pos + 2 < n) insertPos(data, pos, head, prev);
    if (len >= MIN_MATCH && pos + 1 < n) {
      // Lazy step: a longer match starting one byte later beats this one.
      const [len2] = findMatch(data, pos + 1, head, prev, maxChain, len, dist);
      if (len2 > len) {
        litFreq[data[pos]]++;
        pos++;
        continue;
      }
    }
    if (len >= MIN_MATCH) {
      litFreq[LEN_CODE[len]]++;
      distFreq[DIST_CODE[dist]]++;
      for (let k = 1; k < len; k++) {
        if (pos + k + 2 < n) insertPos(data, pos + k, head, prev);
      }
      pos += len;
    } else {
      litFreq[data[pos]]++;
      pos++;
    }
  }
  litFreq[256] = 1; // end of block
  return { litFreq, distFreq };
}

// ---------------------------------------------------------------------------
// Shortest-path (optimal) parse
// ---------------------------------------------------------------------------

// Parse `data` into tokens with the bit-cost model from `litLen`/`distLen`
// (Huffman code lengths; a symbol the model never saw still needs a sane
// cost, so callers pass lengths built from frequencies smoothed by +1).
// Returns { tLen, tVal, count }: tLen[t] is 1 for a literal (tVal[t] the byte)
// or the match length (tVal[t] the distance).
export function optimalParse(data, litLen, distLen, maxChain, allLengths = false) {
  const n = data.length;
  const litCost = new Float64Array(256);
  for (let b = 0; b < 256; b++) litCost[b] = litLen[b];
  const lenCost = new Float64Array(259);
  for (let L = 3; L <= 258; L++) lenCost[L] = litLen[LEN_CODE[L]] + LEN_EXTRA[LEN_CODE[L] - 257];
  const distCost = new Float64Array(WINDOW + 1);
  for (let d = 1; d <= WINDOW; d++) distCost[d] = distLen[DIST_CODE[d]] + DIST_EXTRA[DIST_CODE[d]];

  const cost = new Float64Array(n + 1);
  cost.fill(Infinity);
  cost[0] = 0;
  const fromLen = new Uint16Array(n + 1);
  const fromDist = new Uint16Array(n + 1);
  const head = new Int32Array(HASH_SIZE).fill(-1);
  const prev = new Int32Array(n).fill(-1);
  let prevLen = 0;
  let prevDist = 0;
  for (let i = 0; i < n; i++) {
    const ci = cost[i];
    // A literal always reaches i+1, so every position is reachable.
    const lc = ci + litCost[data[i]];
    if (lc < cost[i + 1]) {
      cost[i + 1] = lc;
      fromLen[i + 1] = 1;
      fromDist[i + 1] = 0;
    }
    if (i + 3 <= n) {
      const [len, dist] = findMatch(data, i, head, prev, maxChain, prevLen, prevDist);
      if (len >= MIN_MATCH) {
        const dc = distCost[dist];
        if (allLengths) {
          for (let L = 3; L <= len; L++) {
            const c = ci + lenCost[L] + dc;
            const j = i + L;
            if (c < cost[j]) {
              cost[j] = c;
              fromLen[j] = L;
              fromDist[j] = dist;
            }
          }
        } else {
          const cands = CANDS[len];
          for (let k = 0; k < cands.length; k++) {
            const L = cands[k];
            const c = ci + lenCost[L] + dc;
            const j = i + L;
            if (c < cost[j]) {
              cost[j] = c;
              fromLen[j] = L;
              fromDist[j] = dist;
            }
          }
        }
      }
      prevLen = len;
      prevDist = dist;
      if (i + 2 < n) insertPos(data, i, head, prev);
    } else {
      prevLen = 0;
      prevDist = 0;
    }
  }
  // Backtrack from n to 0.
  const tLen = new Int32Array(n + 1);
  const tVal = new Int32Array(n + 1);
  let count = 0;
  let j = n;
  while (j > 0) {
    const L = fromLen[j];
    if (L === 1) {
      tLen[count] = 1;
      tVal[count] = data[j - 1];
      j -= 1;
    } else {
      tLen[count] = L;
      tVal[count] = fromDist[j];
      j -= L;
    }
    count++;
  }
  // Reverse in place.
  for (let a = 0, b = count - 1; a < b; a++, b--) {
    const tl = tLen[a];
    const tv = tVal[a];
    tLen[a] = tLen[b];
    tVal[a] = tVal[b];
    tLen[b] = tl;
    tVal[b] = tv;
  }
  return { tLen: tLen.subarray(0, count), tVal: tVal.subarray(0, count), count };
}

// Frequencies of a token stream (plus one end-of-block symbol).
export function tokenFrequencies(tLen, tVal, count) {
  const litFreq = new Int32Array(288);
  const distFreq = new Int32Array(30);
  for (let t = 0; t < count; t++) {
    if (tLen[t] === 1) litFreq[tVal[t]]++;
    else {
      litFreq[LEN_CODE[tLen[t]]]++;
      distFreq[DIST_CODE[tVal[t]]]++;
    }
  }
  litFreq[256] = 1;
  return { litFreq, distFreq };
}

// The same frequencies with every symbol smoothed by +1, so the cost model
// prices symbols the parse has not used yet instead of pricing them free.
function smoothedLengths(freq, maxBits) {
  const s = new Int32Array(freq.length);
  for (let i = 0; i < freq.length; i++) s[i] = freq[i] + 1;
  return huffmanLengths(s, maxBits);
}

// ---------------------------------------------------------------------------
// Assembly: zlib wrapper, the optimal compressor, the safety net
// ---------------------------------------------------------------------------

// Adler-32 of `bytes` (zlib's checksum).
export function adler32(bytes) {
  let a = 1;
  let b = 0;
  for (let i = 0; i < bytes.length; ) {
    const end = Math.min(bytes.length, i + 5552);
    for (; i < end; i++) {
      a += bytes[i];
      b += a;
    }
    a %= 65521;
    b %= 65521;
  }
  return ((b << 16) | a) >>> 0;
}

// How many shortest-path passes to run, by input size: the second pass
// re-estimates the cost model from the first parse and re-parses, which buys
// roughly half a percent at roughly double the parse time — worth it on the
// small images, not on the multi-megabyte ones. Decided by size, never by
// the clock, so two runs are byte-identical.
function passesFor(size) {
  return size <= 1048576 ? 2 : 1;
}

// The optimal-parsing deflate of `data`, as a zlib stream (Uint8Array).
// Emit an arbitrary token stream (tLen/tVal/count) as a zlib stream, using
// the same block splitting as deflateOptimal. Used to measure/compare parses
// (e.g. a greedy longest-match parse) without re-running the DP.
export function emitTokens(data, tLen, tVal, count, blockBytes = 131072) {
  const n = data.length;
  const w = new BitWriter(Math.ceil((n * 9) / 8) + 4096);
  let from = 0;
  let bytes = 0;
  let rawFrom = 0;
  for (let t = 0; t <= count; t++) {
    const isEnd = t === count;
    const tokBytes = isEnd ? 0 : tLen[t] === 1 ? 1 : tLen[t];
    if (!isEnd && bytes + tokBytes > blockBytes && bytes > 0) {
      emitBlock(w, tLen, tVal, from, t, bytes, false, data, rawFrom);
      from = t;
      rawFrom += bytes;
      bytes = 0;
    }
    if (isEnd) break;
    bytes += tokBytes;
  }
  emitBlock(w, tLen, tVal, from, count, bytes, true, data, rawFrom);
  const body = w.bytes();
  const out = new Uint8Array(2 + body.length + 4);
  out[0] = 0x78;
  out[1] = 0x9c;
  out.set(body, 2);
  new DataView(out.buffer).setUint32(2 + body.length, adler32(data));
  return out;
}

export function deflateOptimal(data, opts = {}) {
  const n = data.length;
  const maxChain = opts.maxChain ?? 128;
  const blockBytes = opts.blockBytes ?? 131072;
  const allLengths = opts.allLengths ?? false;
  const passes = opts.passes ?? passesFor(n);
  if (n === 0) {
    // Empty stored block: zlib header, BFINAL=1/BTYPE=00 byte, LEN=0,
    // NLEN=0xffff, Adler-32 of the empty input (= 1).
    const out = new Uint8Array(2 + 5 + 4);
    out[0] = 0x78;
    out[1] = 0x01;
    out[2] = 1;
    out[5] = 0xff;
    out[6] = 0xff;
    out[10] = 1;
    return out;
  }
  const { litFreq, distFreq } = lazyFrequencies(data, maxChain);
  let litLen = smoothedLengths(litFreq, 15);
  let distLen = smoothedLengths(distFreq, 15);
  let tokens = null;
  for (let p = 0; p < passes; p++) {
    tokens = optimalParse(data, litLen, distLen, maxChain, allLengths);
    const f = tokenFrequencies(tokens.tLen, tokens.tVal, tokens.count);
    litLen = smoothedLengths(f.litFreq, 15);
    distLen = smoothedLengths(f.distFreq, 15);
  }
  const { tLen, tVal, count } = tokens;
  const w = new BitWriter(Math.ceil((n * 9) / 8) + 4096);
  // Split the token stream into blocks of at most blockBytes input bytes.
  let from = 0;
  let bytes = 0;
  let rawFrom = 0;
  for (let t = 0; t <= count; t++) {
    const isEnd = t === count;
    const tokBytes = isEnd ? 0 : tLen[t] === 1 ? 1 : tLen[t];
    if (!isEnd && bytes + tokBytes > blockBytes && bytes > 0) {
      emitBlock(w, tLen, tVal, from, t, bytes, false, data, rawFrom);
      from = t;
      rawFrom += bytes;
      bytes = 0;
    }
    if (isEnd) break;
    bytes += tokBytes;
  }
  emitBlock(w, tLen, tVal, from, count, bytes, true, data, rawFrom);
  const body = w.bytes();
  const out = new Uint8Array(2 + body.length + 4);
  out[0] = 0x78;
  out[1] = 0x9c;
  out.set(body, 2);
  new DataView(out.buffer).setUint32(2 + body.length, adler32(data));
  return out;
}

// The smallest verified stream for `data`: this file's optimal parse against
// node:zlib's best levels. The optimal stream is only kept when it inflates
// back to exactly `data`; a failure there (a bug, not a size question) falls
// back to zlib, so a broken parse can never cost an instance.
export function deflateBest(data, opts = {}) {
  const z9 = deflateSync(data, { level: 9 });
  let best = z9;
  const z6 = deflateSync(data, { level: 6 });
  if (z6.length < best.length) best = z6;
  const z9f = deflateSync(data, { level: 9, strategy: constants.Z_FILTERED });
  if (z9f.length < best.length) best = z9f;
  try {
    const opt = deflateOptimal(data, opts);
    if (opt.length < best.length) {
      const back = inflateSync(opt);
      if (back.length === data.length && Buffer.from(back).equals(Buffer.from(data))) best = opt;
    }
  } catch {
    // The optimal parse failed; the zlib stream stands.
  }
  return best;
}
