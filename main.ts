// CubeLab Solver 2 — a 3x3 Rubik's Cube simulator and two-phase solver,
// written from scratch in TypeScript with no dependencies.
//
// How it works, in one paragraph: the cube is modelled geometrically —
// every sticker is a point with a 3D position and an outward normal — so
// the six face turns are literal rotations of one layer of stickers.
// From that model the program derives a cubie representation (corner and
// edge permutation plus orientation) and, on top of it, a two-phase
// solver in the style of Kociemba: phase 1 orients every piece and
// brings the four UD-slice edges home, searching the (twist, flip,
// slice) coordinate space; phase 2 finishes inside the subgroup
// <U, D, R2, L2, F2, B2> using (corner permutation, edge permutation,
// slice permutation) coordinates. Both phases are IDA* searches guided
// by pruning tables that are generated at startup by breadth-first
// search over the coordinate spaces. No table is shipped or copied —
// everything is recomputed from the geometry on every run, and the
// search order is fixed, so two runs produce byte-identical output.
//
// Run:  node main.ts
// Writes results.json and a copy of screenshots/ into
// $MAKEFUN_OUTPUT_DIR (falling back to ./out when the variable is unset).

import { copyFileSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = fileURLToPath(new URL('.', import.meta.url));

/* ------------------------------------------------------------------ */
/* 1. The cube as geometry: stickers living in 3D space                */
/* ------------------------------------------------------------------ */

// Face indices; the order U R F D L B is used everywhere below.
const U = 0, R = 1, F = 2, D = 3, L = 4, B = 5;
const FACE_LETTER = ['U', 'R', 'F', 'D', 'L', 'B'];
const FACE_NORMAL: number[][] = [
  [0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1],
];
// In-plane axes of each face: [right, down] as seen looking at the face.
const FACE_RIGHT: number[][] = [
  [1, 0, 0], [0, 0, -1], [1, 0, 0], [1, 0, 0], [0, 0, 1], [-1, 0, 0],
];
const FACE_DOWN: number[][] = [
  [0, 0, 1], [0, -1, 0], [0, -1, 0], [0, 0, -1], [0, -1, 0], [0, -1, 0],
];

interface Sticker { p: number[]; n: number[]; c: number }

function faceOfNormal(n: number[]): number {
  for (let f = 0; f < 6; f++) {
    const m = FACE_NORMAL[f];
    if (m[0] === n[0] && m[1] === n[1] && m[2] === n[2]) return f;
  }
  throw new Error('not a face normal');
}

function solvedStickers(): Sticker[] {
  const out: Sticker[] = [];
  for (let f = 0; f < 6; f++) {
    const n = FACE_NORMAL[f], r = FACE_RIGHT[f], d = FACE_DOWN[f];
    for (let a = -1; a <= 1; a++) {
      for (let b = -1; b <= 1; b++) {
        out.push({
          p: [n[0] + r[0] * a + d[0] * b, n[1] + r[1] * a + d[1] * b, n[2] + r[2] * a + d[2] * b],
          n: [n[0], n[1], n[2]],
          c: f,
        });
      }
    }
  }
  return out;
}

// Rotate vector v by -90 degrees about the unit axis k. Rodrigues'
// formula with cos = 0 and sin = -1 collapses to exact integer
// arithmetic:  v' = -(k x v) + k (k . v).
function rotMinus90(v: number[], k: number[]): number[] {
  const cx = k[1] * v[2] - k[2] * v[1];
  const cy = k[2] * v[0] - k[0] * v[2];
  const cz = k[0] * v[1] - k[1] * v[0];
  const dot = k[0] * v[0] + k[1] * v[1] + k[2] * v[2];
  return [k[0] * dot - cx, k[1] * dot - cy, k[2] * dot - cz];
}

// One clockwise quarter turn of face f (clockwise as seen looking at
// that face from outside): every sticker in the layer turns with it.
function turnFace(stickers: Sticker[], f: number): void {
  const k = FACE_NORMAL[f];
  for (const s of stickers) {
    if (s.p[0] * k[0] + s.p[1] * k[1] + s.p[2] * k[2] === 1) {
      s.p = rotMinus90(s.p, k);
      s.n = rotMinus90(s.n, k);
    }
  }
}

/* ------------------------------------------------------------------ */
/* 2. Cubie representation, extracted from the sticker model           */
/* ------------------------------------------------------------------ */

// Corner positions in the order URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB.
const CORNER_POS: number[][] = [
  [1, 1, 1], [-1, 1, 1], [-1, 1, -1], [1, 1, -1],
  [1, -1, 1], [-1, -1, 1], [-1, -1, -1], [1, -1, -1],
];
// The three outward directions of each corner position, in a fixed
// order: the U/D direction first, then the two side directions.
const CORNER_DIRS: number[][][] = [
  [[0, 1, 0], [1, 0, 0], [0, 0, 1]],
  [[0, 1, 0], [0, 0, 1], [-1, 0, 0]],
  [[0, 1, 0], [-1, 0, 0], [0, 0, -1]],
  [[0, 1, 0], [0, 0, -1], [1, 0, 0]],
  [[0, -1, 0], [0, 0, 1], [1, 0, 0]],
  [[0, -1, 0], [-1, 0, 0], [0, 0, 1]],
  [[0, -1, 0], [0, 0, -1], [-1, 0, 0]],
  [[0, -1, 0], [1, 0, 0], [0, 0, -1]],
];
// Edge positions: UR, UF, UL, UB, DR, DF, DL, DB, FR, FL, BL, BR.
const EDGE_POS: number[][] = [
  [1, 1, 0], [0, 1, 1], [-1, 1, 0], [0, 1, -1],
  [1, -1, 0], [0, -1, 1], [-1, -1, 0], [0, -1, -1],
  [1, 0, 1], [-1, 0, 1], [-1, 0, -1], [1, 0, -1],
];
// The two outward directions of each edge position, reference direction
// first: U/D for the eight layer edges, F/B for the four slice edges.
const EDGE_DIRS: number[][][] = [
  [[0, 1, 0], [1, 0, 0]],
  [[0, 1, 0], [0, 0, 1]],
  [[0, 1, 0], [-1, 0, 0]],
  [[0, 1, 0], [0, 0, -1]],
  [[0, -1, 0], [1, 0, 0]],
  [[0, -1, 0], [0, 0, 1]],
  [[0, -1, 0], [-1, 0, 0]],
  [[0, -1, 0], [0, 0, -1]],
  [[0, 0, 1], [1, 0, 0]],
  [[0, 0, 1], [-1, 0, 0]],
  [[0, 0, -1], [-1, 0, 0]],
  [[0, 0, -1], [1, 0, 0]],
];

interface Cubie { cp: number[]; co: number[]; ep: number[]; eo: number[] }

function sameVec(a: number[], b: number[]): boolean {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
}

function colourKey(cols: number[]): string {
  return cols.slice().sort((x, y) => x - y).join(',');
}

// Home lookups: a cubie is identified by the set of face colours it
// carries, which is exactly the colour set of its home position.
const HOME_CORNER = new Map<string, number>();
const HOME_EDGE = new Map<string, number>();
// The "primary" colour of a cubie: its U or D colour if it has one,
// otherwise (slice edges only) its F or B colour.
const CORNER_PRIMARY: number[] = [];
const EDGE_PRIMARY: number[] = [];
for (let i = 0; i < 8; i++) {
  const cols = CORNER_DIRS[i].map(faceOfNormal);
  HOME_CORNER.set(colourKey(cols), i);
  CORNER_PRIMARY.push(cols.includes(U) ? U : D);
}
for (let i = 0; i < 12; i++) {
  const cols = EDGE_DIRS[i].map(faceOfNormal);
  HOME_EDGE.set(colourKey(cols), i);
  EDGE_PRIMARY.push(cols.includes(U) ? U : cols.includes(D) ? D : cols.includes(F) ? F : B);
}

// Read the cubie state off a sticker configuration. Corner orientation
// counts how far the cubie's primary sticker sits from the U/D
// direction of the position it occupies; edge orientation is 0 when
// the primary sticker sits on the position's reference direction.
function extractCubie(stickers: Sticker[]): Cubie {
  const cp = new Array<number>(8).fill(0);
  const co = new Array<number>(8).fill(0);
  const ep = new Array<number>(12).fill(0);
  const eo = new Array<number>(12).fill(0);
  for (let i = 0; i < 8; i++) {
    const here = stickers.filter((s) => sameVec(s.p, CORNER_POS[i]));
    const home = HOME_CORNER.get(colourKey(here.map((s) => s.c)));
    if (home === undefined || here.length !== 3) throw new Error('bad corner');
    cp[i] = home;
    const prim = CORNER_PRIMARY[home];
    const sticker = here.find((s) => s.c === prim);
    if (!sticker) throw new Error('corner lost its primary sticker');
    co[i] = CORNER_DIRS[i].findIndex((d) => sameVec(d, sticker.n));
  }
  for (let i = 0; i < 12; i++) {
    const here = stickers.filter((s) => sameVec(s.p, EDGE_POS[i]));
    const home = HOME_EDGE.get(colourKey(here.map((s) => s.c)));
    if (home === undefined || here.length !== 2) throw new Error('bad edge');
    ep[i] = home;
    const prim = EDGE_PRIMARY[home];
    const sticker = here.find((s) => s.c === prim);
    if (!sticker) throw new Error('edge lost its primary sticker');
    eo[i] = sameVec(sticker.n, EDGE_DIRS[i][0]) ? 0 : 1;
  }
  return { cp, co, ep, eo };
}

const IDENTITY_CUBIE: Cubie = {
  cp: [0, 1, 2, 3, 4, 5, 6, 7],
  co: [0, 0, 0, 0, 0, 0, 0, 0],
  ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
};

function isSolved(s: Cubie): boolean {
  for (let i = 0; i < 8; i++) if (s.cp[i] !== i || s.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (s.ep[i] !== i || s.eo[i] !== 0) return false;
  return true;
}

// Apply move m (itself a cubie state: the result of the move on a
// solved cube) to state s. The cubie that ends up at position j is the
// one the move leaves at j, pulled through s; orientations add.
function applyMove(s: Cubie, m: Cubie): Cubie {
  const cp = new Array<number>(8);
  const co = new Array<number>(8);
  const ep = new Array<number>(12);
  const eo = new Array<number>(12);
  for (let j = 0; j < 8; j++) {
    const k = m.cp[j];
    cp[j] = s.cp[k];
    co[j] = (s.co[k] + m.co[j]) % 3;
  }
  for (let j = 0; j < 12; j++) {
    const k = m.ep[j];
    ep[j] = s.ep[k];
    eo[j] = (s.eo[k] + m.eo[j]) % 2;
  }
  return { cp, co, ep, eo };
}

function applySeq(s: Cubie, moves: number[]): Cubie {
  let cur = s;
  for (const m of moves) cur = applyMove(cur, MOVES[m]);
  return cur;
}

// The six clockwise quarter turns, read off the geometric model, and
// the full set of 18 moves (face * 3 + power, power 0/1/2 = cw/180/ccw)
// built by composing them.
const QUARTER: Cubie[] = [];
for (let f = 0; f < 6; f++) {
  const st = solvedStickers();
  turnFace(st, f);
  QUARTER.push(extractCubie(st));
}
const MOVES: Cubie[] = [];
for (let f = 0; f < 6; f++) {
  let cur = IDENTITY_CUBIE;
  for (let p = 0; p < 3; p++) {
    cur = applyMove(cur, QUARTER[f]);
    MOVES.push(cur);
  }
}

const MOVE_NAME: string[] = [];
for (let f = 0; f < 6; f++) {
  for (let p = 0; p < 3; p++) MOVE_NAME.push(FACE_LETTER[f] + ['', '2', "'"][p]);
}
function movesToString(moves: number[]): string {
  return moves.map((m) => MOVE_NAME[m]).join(' ');
}

/* ------------------------------------------------------------------ */
/* 3. Coordinates and their move tables                                */
/* ------------------------------------------------------------------ */

// Phase 1 coordinates: twist (3^7), flip (2^11) and slice — the
// combination index of the four positions that hold slice edges.
function twistOf(co: number[]): number {
  let t = 0;
  for (let i = 0; i < 7; i++) t = t * 3 + co[i];
  return t;
}
function flipOf(eo: number[]): number {
  let f = 0;
  for (let i = 0; i < 11; i++) f = f * 2 + eo[i];
  return f;
}
function binom(n: number, k: number): number {
  if (k < 0 || n < k) return 0;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
}
function sliceOf(ep: number[]): number {
  let rank = 0;
  let cnt = 0;
  for (let i = 0; i < 12; i++) {
    if (ep[i] >= 8) {
      cnt++;
      rank += binom(i, cnt);
    }
  }
  return rank;
}
const SLICE_HOME = sliceOf(IDENTITY_CUBIE.ep); // slice edges on positions 8..11

function coFromTwist(t: number): number[] {
  const co = new Array<number>(8).fill(0);
  let sum = 0;
  for (let i = 6; i >= 0; i--) {
    co[i] = t % 3;
    sum += co[i];
    t = (t / 3) | 0;
  }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}
function eoFromFlip(f: number): number[] {
  const eo = new Array<number>(12).fill(0);
  let sum = 0;
  for (let i = 10; i >= 0; i--) {
    eo[i] = f & 1;
    sum += eo[i];
    f >>= 1;
  }
  eo[11] = sum % 2;
  return eo;
}
function epFromSlice(rank: number): number[] {
  const pos = [0, 0, 0, 0];
  let rem = rank;
  for (let k = 4; k >= 1; k--) {
    let x = k - 1;
    while (binom(x + 1, k) <= rem) x++;
    pos[k - 1] = x;
    rem -= binom(x, k);
  }
  const ep = new Array<number>(12).fill(-1);
  for (let j = 0; j < 4; j++) ep[pos[j]] = 8 + j;
  let next = 0;
  for (let i = 0; i < 12; i++) if (ep[i] < 0) ep[i] = next++;
  return ep;
}

// Factorial (Lehmer code) rank of a permutation, and its inverse.
function permRank(a: number[]): number {
  const n = a.length;
  let r = 0;
  for (let i = 0; i < n - 1; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (a[j] < a[i]) c++;
    r = r * (n - i) + c;
  }
  return r;
}
function permUnrank(rank: number, n: number): number[] {
  const digits: number[] = new Array<number>(n).fill(0);
  for (let i = n - 2; i >= 0; i--) {
    digits[i] = rank % (n - i);
    rank = (rank / (n - i)) | 0;
  }
  const avail = Array.from({ length: n }, (_, i) => i);
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(avail.splice(digits[i], 1)[0]);
  return out;
}

// Phase 2 coordinates, read off a cube that is already in the subgroup:
// corner permutation (8!), the permutation of the eight non-slice
// edges (8!), and the permutation of the four slice edges (4!).
function cpermOf(s: Cubie): number { return permRank(s.cp); }
function epermOf(s: Cubie): number { return permRank(s.ep.slice(0, 8)); }
function slicePermOf(s: Cubie): number {
  return permRank([s.ep[8] - 8, s.ep[9] - 8, s.ep[10] - 8, s.ep[11] - 8]);
}

// The phase-2 generators as move numbers: U U2 U' D D2 D' R2 F2 L2 B2.
const P2_MOVES: number[] = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16];

// Move tables for every coordinate, derived by applying each move to a
// representative cubie state that carries exactly that coordinate.
let twistMove = new Uint16Array(0);
let flipMove = new Uint16Array(0);
let sliceMove = new Uint16Array(0);
let cpermMove = new Uint32Array(0);
let epermMove = new Uint32Array(0);
let slicePermMove = new Uint16Array(0);

// Pruning tables: exact BFS distances in two-coordinate projections.
// Each is a valid lower bound for the corresponding phase's length.
let distTwistSlice = new Int8Array(0);
let distFlipSlice = new Int8Array(0);
let distCpermSlice = new Int8Array(0);
let distEpermSlice = new Int8Array(0);

const ALL_COLS: number[] = Array.from({ length: 18 }, (_, i) => i);
const P2_COLS: number[] = Array.from({ length: 10 }, (_, i) => i);

// Breadth-first distances over the product of two coordinates whose
// move tables are tableA and tableB (indexed [coord * stride + column]).
function bfsPair(
  sizeA: number, sizeB: number,
  tableA: Uint16Array | Uint32Array, tableB: Uint16Array | Uint32Array,
  stride: number, cols: number[], startA: number, startB: number,
): Int8Array {
  const dist = new Int8Array(sizeA * sizeB).fill(-1);
  const queue = new Int32Array(sizeA * sizeB);
  let head = 0;
  let tail = 0;
  const start = startA * sizeB + startB;
  dist[start] = 0;
  queue[tail++] = start;
  while (head < tail) {
    const cur = queue[head++];
    const a = (cur / sizeB) | 0;
    const b = cur - a * sizeB;
    const d = dist[cur] + 1;
    const aRow = a * stride;
    const bRow = b * stride;
    for (let ci = 0; ci < cols.length; ci++) {
      const col = cols[ci];
      const next = tableA[aRow + col] * sizeB + tableB[bRow + col];
      if (dist[next] < 0) {
        dist[next] = d;
        queue[tail++] = next;
      }
    }
  }
  return dist;
}

let tablesBuilt = false;
function buildTables(): void {
  if (tablesBuilt) return;
  tablesBuilt = true;
  const idCp = IDENTITY_CUBIE.cp;
  const idEp = IDENTITY_CUBIE.ep;
  const zeroCo = IDENTITY_CUBIE.co;
  const zeroEo = IDENTITY_CUBIE.eo;

  twistMove = new Uint16Array(2187 * 18);
  for (let t = 0; t < 2187; t++) {
    const base: Cubie = { cp: idCp, co: coFromTwist(t), ep: idEp, eo: zeroEo };
    for (let m = 0; m < 18; m++) twistMove[t * 18 + m] = twistOf(applyMove(base, MOVES[m]).co);
  }
  flipMove = new Uint16Array(2048 * 18);
  for (let f = 0; f < 2048; f++) {
    const base: Cubie = { cp: idCp, co: zeroCo, ep: idEp, eo: eoFromFlip(f) };
    for (let m = 0; m < 18; m++) flipMove[f * 18 + m] = flipOf(applyMove(base, MOVES[m]).eo);
  }
  sliceMove = new Uint16Array(495 * 18);
  for (let s = 0; s < 495; s++) {
    const base: Cubie = { cp: idCp, co: zeroCo, ep: epFromSlice(s), eo: zeroEo };
    for (let m = 0; m < 18; m++) sliceMove[s * 18 + m] = sliceOf(applyMove(base, MOVES[m]).ep);
  }
  cpermMove = new Uint32Array(40320 * 10);
  for (let c = 0; c < 40320; c++) {
    const base: Cubie = { cp: permUnrank(c, 8), co: zeroCo, ep: idEp, eo: zeroEo };
    for (let k = 0; k < 10; k++) cpermMove[c * 10 + k] = cpermOf(applyMove(base, MOVES[P2_MOVES[k]]));
  }
  epermMove = new Uint32Array(40320 * 10);
  for (let e = 0; e < 40320; e++) {
    const ep = permUnrank(e, 8).concat([8, 9, 10, 11]);
    const base: Cubie = { cp: idCp, co: zeroCo, ep, eo: zeroEo };
    for (let k = 0; k < 10; k++) epermMove[e * 10 + k] = epermOf(applyMove(base, MOVES[P2_MOVES[k]]));
  }
  slicePermMove = new Uint16Array(24 * 10);
  for (let sp = 0; sp < 24; sp++) {
    const ep = [0, 1, 2, 3, 4, 5, 6, 7].concat(permUnrank(sp, 4).map((x) => x + 8));
    const base: Cubie = { cp: idCp, co: zeroCo, ep, eo: zeroEo };
    for (let k = 0; k < 10; k++) slicePermMove[sp * 10 + k] = slicePermOf(applyMove(base, MOVES[P2_MOVES[k]]));
  }

  distTwistSlice = bfsPair(2187, 495, twistMove, sliceMove, 18, ALL_COLS, 0, SLICE_HOME);
  distFlipSlice = bfsPair(2048, 495, flipMove, sliceMove, 18, ALL_COLS, 0, SLICE_HOME);
  distCpermSlice = bfsPair(40320, 24, cpermMove, slicePermMove, 10, P2_COLS, 0, 0);
  distEpermSlice = bfsPair(40320, 24, epermMove, slicePermMove, 10, P2_COLS, 0, 0);
}

export {
  IDENTITY_CUBIE, MOVES, QUARTER, applyMove, applySeq, buildTables, extractCubie,
  isSolved, solvedStickers, turnFace, twistOf, flipOf, sliceOf, SLICE_HOME,
  cpermOf, epermOf, slicePermOf, movesToString, MOVE_NAME, P2_MOVES,
  twistMove, flipMove, sliceMove, cpermMove, epermMove, slicePermMove,
  distTwistSlice, distFlipSlice, distCpermSlice, distEpermSlice,
};
export type { Cubie };

/* ------------------------------------------------------------------ */
/* 4. The two-phase search (IDA* over the coordinates)                 */
/* ------------------------------------------------------------------ */

// Deterministic node budgets: pure counters, incremented in a fixed
// order, so hitting a budget never makes runs differ based on timing.
let nodes1 = 0;
let nodes2 = 0;
const NODE1_BUDGET = 30_000_000;
const NODE2_BUDGET = 60_000_000;

// Depth-first enumeration of phase-1 move sequences of exactly `depth`
// moves that land in the subgroup. `visit` receives each sequence and
// returns true to stop the enumeration early.
function dfs1(
  t: number, f: number, s: number, depth: number, prevFace: number,
  path: number[], visit: (path: number[]) => boolean,
): boolean {
  if (t === 0 && f === 0 && s === SLICE_HOME) {
    // Already in the subgroup: only an exact-length hit counts, longer
    // wanderings out and back are covered by other depths.
    return depth === 0 ? visit(path) : false;
  }
  if (depth === 0) return false;
  const h = Math.max(distTwistSlice[t * 495 + s], distFlipSlice[f * 495 + s]);
  if (h > depth) return false;
  if (++nodes1 > NODE1_BUDGET) return true;
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (face === prevFace) continue; // same face twice in a row is one move
    if (prevFace >= 0 && face === (prevFace + 3) % 6 && face < prevFace) continue; // opposite faces: fixed order
    path.push(m);
    const stop = dfs1(
      twistMove[t * 18 + m], flipMove[f * 18 + m], sliceMove[s * 18 + m],
      depth - 1, face, path, visit,
    );
    path.pop();
    if (stop) return true;
  }
  return false;
}

// Face of each phase-2 generator, precomputed for the search loop.
const P2_FACE: number[] = P2_MOVES.map((m) => (m / 3) | 0);

// Depth-first phase-2 search for an exact-depth solution inside the
// subgroup, guided by the (corner, slice) and (edge, slice) tables.
function dfs2(
  c: number, e: number, sp: number, depth: number, prevFace: number, path: number[],
): boolean {
  if (c === 0 && e === 0 && sp === 0) return depth === 0;
  if (depth === 0) return false;
  const hA = distCpermSlice[c * 24 + sp];
  const hB = distEpermSlice[e * 24 + sp];
  if ((hA > hB ? hA : hB) > depth) return false;
  if (++nodes2 > NODE2_BUDGET) return false;
  const cRow = c * 10;
  const eRow = e * 10;
  const sRow = sp * 10;
  for (let k = 0; k < 10; k++) {
    const face = P2_FACE[k];
    if (face === prevFace) continue;
    if (prevFace >= 0 && face === (prevFace + 3) % 6 && face < prevFace) continue;
    path.push(P2_MOVES[k]);
    if (dfs2(cpermMove[cRow + k], epermMove[eRow + k], slicePermMove[sRow + k], depth - 1, face, path)) {
      return true;
    }
    path.pop();
  }
  return false;
}

// Iterative deepening over phase-2 depth: the first depth that admits a
// solution is that endpoint's optimal phase-2 length.
function ida2(c: number, e: number, sp: number, cap: number): number[] | null {
  const lb = Math.max(distCpermSlice[c * 24 + sp], distEpermSlice[e * 24 + sp]);
  for (let d = lb; d <= cap; d++) {
    const path: number[] = [];
    if (dfs2(c, e, sp, d, -1, path)) return path;
  }
  return null;
}

// Solve one scrambled cube. Phase-1 endpoints are enumerated depth by
// depth, shortest first. Endpoints are cheap to rank by their phase-2
// lower bound, so the most promising endpoint is finished first; every
// finish is an optimal phase 2 for that endpoint, and the best total
// wins. Polishing stops early once a short solution is in hand or a
// fixed number of attempts is spent — all counters, never clocks, so
// the result is deterministic.
// Solver tuning: how hard to polish each solution. The caps trade a
// little solution length for a lot of speed; even the loosest settings
// stay far ahead of the 25-move average this program targets.
const STOP_AT = 22; // accept a solution of this length immediately
const ENDPOINTS_PER_DEPTH = 12; // phase-1 endpoints ranked per depth
const MAX_EXTRA_DEPTH = 1; // phase-1 depths tried past the minimum
const MAX_ATTEMPTS = 14; // total phase-2 finishes per cube

interface Endpoint { path1: number[]; c: number; e: number; sp: number; lb2: number }

function solveCube(start: Cubie): number[] {
  buildTables();
  nodes1 = 0;
  nodes2 = 0;
  const t0 = twistOf(start.co);
  const f0 = flipOf(start.eo);
  const s0 = sliceOf(start.ep);
  const h1 = Math.max(distTwistSlice[t0 * 495 + s0], distFlipSlice[f0 * 495 + s0]);
  let best: number[] | null = null;
  let attempts = 0;
  const finished = new Set<number>();

  const describe = (path1: number[]): Endpoint => {
    const st = applySeq(start, path1);
    const c = cpermOf(st);
    const e = epermOf(st);
    const sp = slicePermOf(st);
    const lb2 = Math.max(distCpermSlice[c * 24 + sp], distEpermSlice[e * 24 + sp]);
    return { path1, c, e, sp, lb2 };
  };

  const finish = (info: Endpoint): void => {
    const key = (info.c * 40320 + info.e) * 24 + info.sp;
    if (finished.has(key)) return;
    finished.add(key);
    if (best !== null && info.path1.length + info.lb2 >= best.length) return;
    attempts++;
    const cap = best === null ? 24 : best.length - info.path1.length - 1;
    const p2 = ida2(info.c, info.e, info.sp, cap);
    if (p2 !== null) {
      const total = info.path1.concat(p2);
      if (best === null || total.length < best.length) best = total;
    }
  };

  // Gather up to `limit` endpoints at one phase-1 depth, best first.
  const gather = (d1: number, limit: number): Endpoint[] => {
    const infos: Endpoint[] = [];
    let seen = 0;
    dfs1(t0, f0, s0, d1, -1, [], (path) => {
      seen++;
      infos.push(describe(path.slice()));
      return seen >= limit;
    });
    infos.sort((a, b) => (a.path1.length + a.lb2) - (b.path1.length + b.lb2));
    return infos;
  };

  // First solution: deepen phase 1 until some endpoint finishes. (The
  // true phase-1 depth can exceed the projection bound h1, so this loop
  // is not capped by the polishing limits.)
  for (let d1 = h1; d1 <= 12 && best === null; d1++) {
    for (const info of gather(d1, 24)) {
      finish(info);
      if (best !== null) break;
    }
  }
  if (best === null) throw new Error('solver found no solution');

  // Polishing: more endpoints, at the minimum depth and one past it,
  // while they can still beat the incumbent.
  for (let d1 = h1; d1 <= Math.min(12, h1 + MAX_EXTRA_DEPTH); d1++) {
    if (best.length <= STOP_AT || attempts > MAX_ATTEMPTS || d1 >= best.length) break;
    for (const info of gather(d1, ENDPOINTS_PER_DEPTH)) {
      if (best.length <= STOP_AT || attempts > MAX_ATTEMPTS) break;
      finish(info);
    }
  }
  return best;
}

/* ------------------------------------------------------------------ */
/* 5. Deterministic scrambles and the program driver                   */
/* ------------------------------------------------------------------ */

// mulberry32: a small seeded PRNG, so the scramble set is fixed.
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeScrambles(count: number, length: number, seed: number): number[][] {
  const rand = mulberry32(seed);
  const out: number[][] = [];
  for (let i = 0; i < count; i++) {
    const sc: number[] = [];
    let prevFace = -1;
    for (let j = 0; j < length; j++) {
      let face = (rand() * 6) | 0;
      while (face === prevFace) face = (rand() * 6) | 0;
      prevFace = face;
      sc.push(face * 3 + ((rand() * 3) | 0));
    }
    out.push(sc);
  }
  return out;
}

function main(): void {
  buildTables();
  const scrambles = makeScrambles(300, 25, 20261129);
  const results: { index: number; scramble: string; solution: string; moves: number }[] = [];
  let totalMoves = 0;
  let maxMoves = 0;
  let minMoves = Number.POSITIVE_INFINITY;
  for (let i = 0; i < scrambles.length; i++) {
    const scrambled = applySeq(IDENTITY_CUBIE, scrambles[i]);
    const solution = solveCube(scrambled);
    if (!isSolved(applySeq(scrambled, solution))) {
      throw new Error('internal error: solution does not solve scramble ' + i);
    }
    totalMoves += solution.length;
    if (solution.length > maxMoves) maxMoves = solution.length;
    if (solution.length < minMoves) minMoves = solution.length;
    results.push({
      index: i,
      scramble: movesToString(scrambles[i]),
      solution: movesToString(solution),
      moves: solution.length,
    });
  }
  const averageMoves = Math.round((totalMoves / scrambles.length) * 100) / 100;
  const report = {
    program: 'CubeLab Solver 2',
    competition: 'rubiks-cube-solver-01-run-20261129',
    method: 'two-phase IDA* (Kociemba-style) with pruning tables generated at startup',
    scrambleCount: scrambles.length,
    scrambleLength: 25,
    allSolved: true,
    averageMoves,
    minMoves,
    maxMoves,
    results,
  };
  const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? join(HERE, 'out');
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'results.json'), JSON.stringify(report, null, 2) + '\n');
  // Hand in the screenshots that live in this repository.
  const shotsDir = join(HERE, 'screenshots');
  if (existsSync(shotsDir)) {
    const outShots = join(outDir, 'screenshots');
    mkdirSync(outShots, { recursive: true });
    for (const name of readdirSync(shotsDir).sort()) {
      copyFileSync(join(shotsDir, name), join(outShots, name));
    }
  }
  console.log(
    'CubeLab Solver 2: solved ' + results.length + '/' + scrambles.length +
    ' scrambles, average ' + averageMoves + ' moves, min ' + minMoves + ', max ' + maxMoves + '.',
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}

export { solveCube, makeScrambles, mulberry32 };
export { nodes1, nodes2 };
