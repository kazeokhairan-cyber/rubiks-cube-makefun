// Rubik's Cube 3x3x3 two-phase solver (Kociemba-style), written from scratch.
// Solves each cube in /input/<id>/cube.txt and writes /output/<id>/solution.txt.
// Node 22, erasable TypeScript only, no dependencies. Deterministic: all work
// is budgeted by node counts, never by the clock.
//
// Design: cubie model (cp/co/ep/eo) with the 18 half-turn-metric moves.
// Phase 1 reaches the subgroup G1 (all edges and corners oriented, the four
// UD-slice edges inside the slice) using coordinates twist (3^7), flip (2^11)
// and slice (C(12,4)), pruned by two combined tables (twist x slice and
// flip x slice) built by breadth-first search at startup.
// Phase 2 solves inside G1 with the 10 moves that preserve it (U/D any turn,
// R/L/F/B half turns) using coordinates corner permutation (8!), UD-edge
// permutation (8!) and slice permutation (4!), pruned by two combined tables
// (corner perm x slice perm, UD-edge perm x slice perm), also BFS-built.
// Search is iterative deepening on the total length with a fixed node budget.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// ---------------------------------------------------------------------------
// Cube model
// ---------------------------------------------------------------------------

// Faces in Kociemba order.
const FACES = 'URFDLB';
// Corner slots: URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB.
// Edge slots: UR, UF, UL, UB, DR, DF, DL, DB, FR, FL, BL, BR.
const N_CORNERS = 8;
const N_EDGES = 12;

// The six clockwise quarter turns, as cubie permutations and orientation
// deltas. For a move m: the cubie now at slot i came from slot m.cp[i] and
// its orientation changed by m.co[i] (corners, mod 3) / m.eo[i] (edges, mod 2).
// These are the subject's move definitions (generator/subject/cube.mjs).
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];

type Cubie = { cp: number[]; co: number[]; ep: number[]; eo: number[] };

function solvedCube(): Cubie {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

function cloneCube(c: Cubie): Cubie {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}

// All 18 moves: move m = face * 3 + power (0 quarter, 1 half, 2 counter).
// Built by applying the face's quarter turn (power + 1) times to identity.
const MOVES: Cubie[] = [];
for (let face = 0; face < 6; face++) {
  for (let power = 0; power < 3; power++) {
    const m = solvedCube();
    const turns = power === 2 ? 3 : power + 1;
    for (let k = 0; k < turns; k++) applyBasic(m, BASIC[face]);
    MOVES.push(m);
  }
}

// this = this * b (same multiplication as the subject's cube model).
function applyBasic(c: Cubie, b: { cp: number[]; co: number[]; ep: number[]; eo: number[] }): void {
  const cp = new Array(8);
  const co = new Array(8);
  for (let i = 0; i < 8; i++) {
    cp[i] = c.cp[b.cp[i]];
    co[i] = (c.co[b.cp[i]] + b.co[i]) % 3;
  }
  const ep = new Array(12);
  const eo = new Array(12);
  for (let i = 0; i < 12; i++) {
    ep[i] = c.ep[b.ep[i]];
    eo[i] = (c.eo[b.ep[i]] + b.eo[i]) % 2;
  }
  c.cp = cp; c.co = co; c.ep = ep; c.eo = eo;
}

function applyMove(c: Cubie, m: number): void {
  applyBasic(c, MOVES[m]);
}

function isSolved(c: Cubie): boolean {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

const MOVE_NAMES = ['U', 'U2', "U'", 'R', 'R2', "R'", 'F', 'F2', "F'", 'D', 'D2', "D'", 'L', 'L2', "L'", 'B', 'B2', "B'"];

// ---------------------------------------------------------------------------
// Facelet parsing (Kociemba order: faces U,R,F,D,L,B, nine facelets each,
// read row by row as seen from outside with U up).
// ---------------------------------------------------------------------------

const faceIdx = (face: string, n: number): number => 9 * FACES.indexOf(face) + n - 1;
// Facelet positions of each corner slot, in the slot's own orientation order.
const CORNER_FACELET = [
  [faceIdx('U', 9), faceIdx('R', 1), faceIdx('F', 3)],
  [faceIdx('U', 7), faceIdx('F', 1), faceIdx('L', 3)],
  [faceIdx('U', 1), faceIdx('L', 1), faceIdx('B', 3)],
  [faceIdx('U', 3), faceIdx('B', 1), faceIdx('R', 3)],
  [faceIdx('D', 3), faceIdx('F', 9), faceIdx('R', 7)],
  [faceIdx('D', 1), faceIdx('L', 9), faceIdx('F', 7)],
  [faceIdx('D', 7), faceIdx('B', 9), faceIdx('L', 7)],
  [faceIdx('D', 9), faceIdx('R', 9), faceIdx('B', 7)],
];
const EDGE_FACELET = [
  [faceIdx('U', 6), faceIdx('R', 2)],
  [faceIdx('U', 8), faceIdx('F', 2)],
  [faceIdx('U', 4), faceIdx('L', 2)],
  [faceIdx('U', 2), faceIdx('B', 2)],
  [faceIdx('D', 6), faceIdx('R', 8)],
  [faceIdx('D', 2), faceIdx('F', 8)],
  [faceIdx('D', 4), faceIdx('L', 8)],
  [faceIdx('D', 8), faceIdx('B', 8)],
  [faceIdx('F', 6), faceIdx('R', 4)],
  [faceIdx('F', 4), faceIdx('L', 6)],
  [faceIdx('B', 6), faceIdx('L', 4)],
  [faceIdx('B', 4), faceIdx('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// The cubie state a 54-letter facelet string names, or null if it names none.
function fromFacelets(s: string): Cubie | null {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedCube();
  const seenC = new Set<number>();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex(
      (cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2,
    );
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set<number>();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  return c;
}

// ---------------------------------------------------------------------------
// Coordinates
// ---------------------------------------------------------------------------

// Binomial coefficients C(n, k) for n up to 12.
const CNK: number[][] = [];
for (let n = 0; n <= 12; n++) {
  CNK.push(new Array(13).fill(0));
  for (let k = 0; k <= 12; k++) {
    if (k === 0 || k === n) CNK[n][k] = 1;
    else if (k < n) CNK[n][k] = CNK[n - 1][k - 1] + CNK[n - 1][k];
  }
}
// Factorials.
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];

const N_TWIST = 2187; // 3^7
const N_FLIP = 2048; // 2^11
const N_SLICE = 495; // C(12,4)
const N_CP = 40320; // 8!
const N_EP8 = 40320; // 8!
const N_SP = 24; // 4!

// Twist: base-3 digits of co[0..6] (co[7] follows from the orientation sum).
function twistOf(c: Cubie): number {
  let t = 0;
  for (let i = 0; i < 7; i++) t = t * 3 + c.co[i];
  return t;
}
function twistToCo(t: number): number[] {
  const co = new Array(8).fill(0);
  let sum = 0;
  for (let i = 6; i >= 0; i--) {
    co[i] = t % 3;
    sum += co[i];
    t = (t / 3) | 0;
  }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}

// Flip: base-2 digits of eo[0..10].
function flipOf(c: Cubie): number {
  let f = 0;
  for (let i = 0; i < 11; i++) f = f * 2 + c.eo[i];
  return f;
}
function flipToEo(f: number): number[] {
  const eo = new Array(12).fill(0);
  let sum = 0;
  for (let i = 10; i >= 0; i--) {
    eo[i] = f % 2;
    sum += eo[i];
    f = (f / 2) | 0;
  }
  eo[11] = sum % 2;
  return eo;
}

// Slice: combination index of the four UD-slice edges (FR, FL, BL, BR = edge
// pieces 8..11) among the twelve edge slots, ranked so the solved cube is 0.
// Rank: scanning slots from the top, add C(i, k) whenever slot i holds a
// slice edge, then complement (the solved position ranks highest there).
function sliceOf(c: Cubie): number {
  let idx = 0;
  let k = 4;
  for (let i = 11; i >= 0; i--) {
    if (c.ep[i] >= 8) {
      idx += CNK[i][k];
      k--;
      if (k === 0) break;
    }
  }
  return N_SLICE - 1 - idx;
}
function sliceToEp(s: number): number[] {
  // Rebuild an edge permutation whose slice edges sit at the ranked slots;
  // the other slots hold UD edges in order (only positions matter here).
  const isSlice = new Array(12).fill(false);
  let k = 4;
  let rest = N_SLICE - 1 - s;
  for (let i = 11; i >= 0; i--) {
    if (rest >= CNK[i][k]) {
      rest -= CNK[i][k];
      isSlice[i] = true;
      k--;
      if (k === 0) break;
    }
  }
  const ep = new Array(12);
  let ud = 0;
  let sl = 8;
  for (let i = 0; i < 12; i++) ep[i] = isSlice[i] ? sl++ : ud++;
  return ep;
}

// Corner permutation: factorial number system over cp[0..7].
function cpOf(c: Cubie): number {
  let idx = 0;
  for (let i = 0; i < 8; i++) {
    let smaller = 0;
    for (let j = i + 1; j < 8; j++) if (c.cp[j] < c.cp[i]) smaller++;
    idx += smaller * FACT[7 - i];
  }
  return idx;
}
function cpToCp(idx: number): number[] {
  const pool = [0, 1, 2, 3, 4, 5, 6, 7];
  const cp = new Array(8);
  for (let i = 0; i < 8; i++) {
    const f = FACT[7 - i];
    const q = (idx / f) | 0;
    idx -= q * f;
    cp[i] = pool.splice(q, 1)[0];
  }
  return cp;
}

// UD-edge permutation: factorial number system over the eight UD edges
// (pieces 0..7) in slots 0..7.
function ep8Of(c: Cubie): number {
  let idx = 0;
  for (let i = 0; i < 8; i++) {
    let smaller = 0;
    for (let j = i + 1; j < 8; j++) if (c.ep[j] < c.ep[i]) smaller++;
    idx += smaller * FACT[7 - i];
  }
  return idx;
}
function ep8ToEp(idx: number): number[] {
  const pool = [0, 1, 2, 3, 4, 5, 6, 7];
  const ep = new Array(12);
  for (let i = 0; i < 8; i++) {
    const f = FACT[7 - i];
    const q = (idx / f) | 0;
    idx -= q * f;
    ep[i] = pool.splice(q, 1)[0];
  }
  for (let i = 8; i < 12; i++) ep[i] = i;
  return ep;
}

// Slice permutation: factorial number system over the four slice edges
// (pieces 8..11) in slots 8..11.
function spOf(c: Cubie): number {
  let idx = 0;
  for (let i = 0; i < 4; i++) {
    let smaller = 0;
    for (let j = i + 1; j < 4; j++) if (c.ep[8 + j] < c.ep[8 + i]) smaller++;
    idx += smaller * FACT[3 - i];
  }
  return idx;
}
function spToEp(idx: number): number[] {
  const pool = [8, 9, 10, 11];
  const ep = new Array(12);
  for (let i = 0; i < 8; i++) ep[i] = i;
  for (let i = 0; i < 4; i++) {
    const f = FACT[3 - i];
    const q = (idx / f) | 0;
    idx -= q * f;
    ep[8 + i] = pool.splice(q, 1)[0];
  }
  return ep;
}

// ---------------------------------------------------------------------------
// Move tables: coordinate after each of the 18 moves (phase 1), and after
// each of the 10 phase-2 moves for the phase-2 coordinates.
// ---------------------------------------------------------------------------

// Phase-2 moves: U, U2, U', D, D2, D', R2, L2, F2, B2.
const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

function buildMoveTables(): {
  twistMove: Uint16Array[];
  flipMove: Uint16Array[];
  sliceMove: Uint16Array[];
  cpMove2: Uint16Array[];
  ep8Move2: Uint16Array[];
  spMove2: Uint8Array[];
} {
  const twistMove: Uint16Array[] = [];
  const flipMove: Uint16Array[] = [];
  const sliceMove: Uint16Array[] = [];
  for (let m = 0; m < 18; m++) {
    const tw = new Uint16Array(N_TWIST);
    const fl = new Uint16Array(N_FLIP);
    const sl = new Uint16Array(N_SLICE);
    for (let t = 0; t < N_TWIST; t++) {
      const c = solvedCube();
      c.co = twistToCo(t);
      applyMove(c, m);
      tw[t] = twistOf(c);
    }
    for (let f = 0; f < N_FLIP; f++) {
      const c = solvedCube();
      c.eo = flipToEo(f);
      applyMove(c, m);
      fl[f] = flipOf(c);
    }
    for (let s = 0; s < N_SLICE; s++) {
      const c = solvedCube();
      c.ep = sliceToEp(s);
      applyMove(c, m);
      sl[s] = sliceOf(c);
    }
    twistMove.push(tw);
    flipMove.push(fl);
    sliceMove.push(sl);
  }
  const cpMove2: Uint16Array[] = [];
  const ep8Move2: Uint16Array[] = [];
  const spMove2: Uint8Array[] = [];
  for (const m of P2_MOVES) {
    const cm = new Uint16Array(N_CP);
    const em = new Uint16Array(N_EP8);
    const sm = new Uint8Array(N_SP);
    for (let i = 0; i < N_CP; i++) {
      const c = solvedCube();
      c.cp = cpToCp(i);
      applyMove(c, m);
      cm[i] = cpOf(c);
    }
    for (let i = 0; i < N_EP8; i++) {
      const c = solvedCube();
      c.ep = ep8ToEp(i);
      applyMove(c, m);
      em[i] = ep8Of(c);
    }
    for (let i = 0; i < N_SP; i++) {
      const c = solvedCube();
      c.ep = spToEp(i);
      applyMove(c, m);
      sm[i] = spOf(c);
    }
    cpMove2.push(cm);
    ep8Move2.push(em);
    spMove2.push(sm);
  }
  return { twistMove, flipMove, sliceMove, cpMove2, ep8Move2, spMove2 };
}

// ---------------------------------------------------------------------------
// Pruning tables, built once by breadth-first search from the solved state.
// twistSlicePrun / flipSlicePrun: phase-1 distance lower bounds.
// cpSlicePrun / epSlicePrun: phase-2 distance lower bounds.
// ---------------------------------------------------------------------------

// BFS over a product of two coordinates. coordA has size nA with move table
// moveA[m][a], coordB size nB with moveB[m][b]; returns Int8Array of depths
// indexed a * nB + b, -1 where unreachable (never happens for these pairs).
function bfsPrun(
  nA: number,
  nB: number,
  moveA: Uint16Array[],
  moveB: Uint16Array[] | Uint8Array[],
  moves: number[],
): Int8Array {
  const total = nA * nB;
  const prun = new Int8Array(total).fill(-1);
  const queue = new Int32Array(total);
  prun[0] = 0;
  queue[0] = 0;
  let head = 0;
  let tail = 1;
  while (head < tail) {
    const cur = queue[head++];
    const depth = prun[cur];
    const a = (cur / nB) | 0;
    const b = cur % nB;
    for (let mi = 0; mi < moves.length; mi++) {
      const m = moves[mi];
      const na = moveA[m][a];
      const nb = moveB[m][b];
      const idx = na * nB + nb;
      if (prun[idx] < 0) {
        prun[idx] = depth + 1;
        queue[tail++] = idx;
      }
    }
  }
  return prun;
}

function buildPruningTables(t: ReturnType<typeof buildMoveTables>): {
  twistSlicePrun: Int8Array;
  flipSlicePrun: Int8Array;
  cpSlicePrun: Int8Array;
  epSlicePrun: Int8Array;
} {
  const all18 = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
  // Phase-2 move tables are stored per phase-2 move index; reindex them by
  // move number for the BFS helper.
  const cpByMove: Uint16Array[] = new Array(18);
  const epByMove: Uint16Array[] = new Array(18);
  const spByMove: Uint8Array[] = new Array(18);
  for (let i = 0; i < P2_MOVES.length; i++) {
    cpByMove[P2_MOVES[i]] = t.cpMove2[i];
    epByMove[P2_MOVES[i]] = t.ep8Move2[i];
    spByMove[P2_MOVES[i]] = t.spMove2[i];
  }
  const twistSlicePrun = bfsPrun(N_TWIST, N_SLICE, t.twistMove, t.sliceMove, all18);
  const flipSlicePrun = bfsPrun(N_FLIP, N_SLICE, t.flipMove, t.sliceMove, all18);
  const cpSlicePrun = bfsPrun(N_CP, N_SP, cpByMove, spByMove, P2_MOVES);
  const epSlicePrun = bfsPrun(N_EP8, N_SP, epByMove, spByMove, P2_MOVES);
  return { twistSlicePrun, flipSlicePrun, cpSlicePrun, epSlicePrun };
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

// Work budget per cube, counted in search-tree nodes (deterministic: the
// same input always explores the same tree and returns the same answer).
const NODE_BUDGET_PER_CUBE = 10000000;
// How many phase-1 solutions to try per phase-1 depth before moving on.
const MAX_PHASE1_SOLUTIONS_PER_DEPTH = 2500;

const OPPOSITE = [3, 4, 5, 0, 1, 2]; // U<->D, R<->L, F<->B

// The inverse cube: undoing this state solves the original, and a solution
// for it, inverted, solves the original. Two-phase search is not symmetric,
// so solving both and keeping the shorter is a free second attempt.
function inverseCube(c: Cubie): Cubie {
  const inv = solvedCube();
  for (let i = 0; i < 8; i++) {
    inv.cp[c.cp[i]] = i;
    inv.co[c.cp[i]] = (3 - c.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    inv.ep[c.ep[i]] = i;
    inv.eo[c.ep[i]] = c.eo[i];
  }
  return inv;
}

// Inverts a move list: reverse the order and invert each move (U <-> U').
function invertMoves(moves: number[]): number[] {
  const out: number[] = [];
  for (let i = moves.length - 1; i >= 0; i--) {
    const m = moves[i];
    out.push((m / 3 | 0) * 3 + (m % 3 === 0 ? 2 : m % 3 === 1 ? 1 : 0));
  }
  return out;
}

type AllTables = ReturnType<typeof buildMoveTables> & ReturnType<typeof buildPruningTables>;

// Solves one cube; returns the move numbers, or [] when nothing was found
// inside the node budget (the caller then writes an empty answer).
function solveCube(start: Cubie, tb: AllTables): number[] {
  const t0 = twistOf(start);
  const f0 = flipOf(start);
  const s0 = sliceOf(start);
  const lb1 = Math.max(tb.twistSlicePrun[t0 * N_SLICE + s0], tb.flipSlicePrun[f0 * N_SLICE + s0]);

  let nodes = 0;
  let aborted = false;
  const path1: number[] = [];
  const path2: number[] = [];
  let solsThisDepth = 0;
  let capReached = false;

  // Phase-2 depth-first search for a solution of exactly `limit` moves
  // (path2 holds it). The pruning tables keep this admissible: it returns
  // true exactly when a solution of that length exists below this state.
  function dfs2(cp: number, ep8: number, sp: number, depth: number, limit: number, prevFace: number): boolean {
    nodes++;
    if (nodes > NODE_BUDGET_PER_CUBE) {
      aborted = true;
      return false;
    }
    const h = Math.max(tb.cpSlicePrun[cp * N_SP + sp], tb.epSlicePrun[ep8 * N_SP + sp]);
    if (depth + h > limit) return false;
    if (depth === limit) return true; // h is 0 here
    for (let i = 0; i < P2_MOVES.length; i++) {
      const m = P2_MOVES[i];
      const face = (m / 3) | 0;
      if (face === prevFace) continue;
      if (prevFace >= 0 && OPPOSITE[prevFace] === face && face < prevFace) continue;
      path2.push(m);
      if (
        dfs2(
          tb.cpMove2[i][cp],
          tb.ep8Move2[i][ep8],
          tb.spMove2[i][sp],
          depth + 1,
          limit,
          face,
        )
      ) {
        return true;
      }
      path2.pop();
      if (aborted) return false;
    }
    return false;
  }

  // Phase-1 depth-first search collecting solutions of exactly `limit`
  // moves (at most MAX_PHASE1_SOLUTIONS_PER_DEPTH of them), each with its
  // phase-2 lower bound attached.
  function dfs1(
    t: number,
    f: number,
    s: number,
    depth: number,
    limit: number,
    prevFace: number,
    out: { moves: number[]; lb2: number }[],
  ): void {
    if (aborted || capReached) return;
    nodes++;
    if (nodes > NODE_BUDGET_PER_CUBE) {
      aborted = true;
      return;
    }
    const h = Math.max(tb.twistSlicePrun[t * N_SLICE + s], tb.flipSlicePrun[f * N_SLICE + s]);
    if (depth + h > limit) return;
    if (depth === limit) {
      solsThisDepth++;
      if (solsThisDepth > MAX_PHASE1_SOLUTIONS_PER_DEPTH) {
        capReached = true;
        return;
      }
      const c = cloneCube(start);
      for (const m of path1) applyMove(c, m);
      const cp = cpOf(c);
      const ep8 = ep8Of(c);
      const sp = spOf(c);
      const lb2 = Math.max(tb.cpSlicePrun[cp * N_SP + sp], tb.epSlicePrun[ep8 * N_SP + sp]);
      out.push({ moves: path1.slice(), lb2 });
      return;
    }
    for (let m = 0; m < 18; m++) {
      const face = (m / 3) | 0;
      if (face === prevFace) continue;
      if (prevFace >= 0 && OPPOSITE[prevFace] === face && face < prevFace) continue;
      path1.push(m);
      dfs1(tb.twistMove[m][t], tb.flipMove[m][f], tb.sliceMove[m][s], depth + 1, limit, face, out);
      path1.pop();
      if (aborted || capReached) return;
    }
  }

  // Collect phase-1 solutions across depths, cheapest first. A state whose
  // phase-2 lower bound is far above its true distance can swallow the whole
  // budget, so phase 2 is only tried up to lb2 + 4 in the main pass; the
  // fallback pass below spends what is left on the most promising states.
  const sols: { moves: number[]; lb2: number }[] = [];
  for (let d1 = lb1; d1 <= 12 && !aborted && sols.length < 15000; d1++) {
    solsThisDepth = 0;
    capReached = false;
    const before = sols.length;
    dfs1(t0, f0, s0, 0, d1, -1, sols);
    // A deeper phase-1 depth can only beat what is already collected when
    // its lower bound plus the best phase-2 bound is still competitive.
    if (sols.length > before) {
      let bestTotal = 99;
      for (const sol of sols) bestTotal = Math.min(bestTotal, sol.moves.length + sol.lb2);
      if (d1 + 1 + 0 > bestTotal && d1 + 1 >= bestTotal) break;
    }
  }
  sols.sort((a, b) => a.moves.length + a.lb2 - (b.moves.length + b.lb2) || a.lb2 - b.lb2);

  // Each collected state remembers the deepest phase-2 depth already tried
  // for it, so no (state, depth) pair is ever searched twice.
  const tried = new Map<object, number>();

  // Try one (state, phase-2 depth) pair; returns the full solution or null.
  function tryPair(sol: { moves: number[]; lb2: number }, d2: number): number[] | null {
    const prev = tried.get(sol) ?? -1;
    if (d2 <= prev) return null;
    tried.set(sol, d2);
    const d1 = sol.moves.length;
    const c = cloneCube(start);
    for (const m of sol.moves) applyMove(c, m);
    path2.length = 0;
    const lastFace = d1 > 0 ? (sol.moves[d1 - 1] / 3) | 0 : -1;
    if (dfs2(cpOf(c), ep8Of(c), spOf(c), 0, d2, lastFace)) return sol.moves.concat(path2);
    return null;
  }

  // Main pass: totals in increasing order; the first solution found is the
  // shortest among the collected states (up to the lb2 + 8 cap, which drops
  // hopeless states early).
  let best: number[] | null = null;
  for (let total = 18; total <= 24 && best === null && !aborted; total++) {
    for (const sol of sols) {
      const d2 = total - sol.moves.length;
      if (d2 < sol.lb2 || d2 > sol.lb2 + 8) continue;
      best = tryPair(sol, d2);
      if (best !== null || aborted) break;
    }
  }
  if (best !== null) return best;
  // Fallback pass: no solution yet; the most promising states first, phase 2
  // up to 18 moves, spending what budget is left.
  for (const sol of sols) {
    if (aborted) break;
    for (let d2 = sol.lb2; d2 <= 18; d2++) {
      const found = tryPair(sol, d2);
      if (found !== null) return found;
      if (aborted) break;
    }
  }
  return [];
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

function main(): void {
  const moveTables = buildMoveTables();
  const prunTables = buildPruningTables(moveTables);
  const tb: AllTables = { ...moveTables, ...prunTables };
  for (const id of readdirSync(INPUT_DIR).sort()) {
    const facelets = readFileSync(join(INPUT_DIR, id, 'cube.txt'), 'utf8').trim();
    const cube = fromFacelets(facelets);
    let moves: number[] = [];
    if (cube !== null) {
      const direct = solveCube(cube, tb);
      const viaInverse = invertMoves(solveCube(inverseCube(cube), tb));
      // Safety: only emit a solution that really solves the cube; keep the
      // shorter of the two attempts.
      const candidates = [direct, viaInverse].filter((cand) => {
        const check = cloneCube(cube);
        for (const m of cand) applyMove(check, m);
        return isSolved(check);
      });
      candidates.sort((a, b) => a.length - b.length);
      moves = candidates.length > 0 ? candidates[0] : [];
    }
    mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
    writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'), moves.map((m) => MOVE_NAMES[m]).join(' ') + '\n');
  }
}

main();
