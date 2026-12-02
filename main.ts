// Rubik's Cube solver — Kociemba two-phase algorithm, implemented from scratch.
//
// Input:  54-character facelet strings (Kociemba order U,R,F,D,L,B; 9 facelets
//         per face). Primary source is the grader layout: one subdirectory
//         per instance under $MAKEFUN_INPUT_DIR (default /input), each holding
//         a cube.txt. Fallbacks: argv[2] / ./cube.txt / *.txt / subdirs / stdin.
// Output: in the grader layout, <id>/solution.txt under $MAKEFUN_OUTPUT_DIR
//         (default /output); solutions are also printed to stdout, one per
//         cube, Singmaster notation, half-turn metric.
//
// All move and pruning tables are generated at startup by deterministic BFS
// (no data files, no network, no randomness, no wall-clock cutoffs — the search
// is bounded by a fixed node budget, so output is fully deterministic).

import * as fs from "node:fs";
import * as path from "node:path";

// ---------------------------------------------------------------------------
// Cubie-level cube definition (standard Kociemba conventions)
// Corners: 0=URF 1=UFL 2=ULB 3=UBR 4=DFR 5=DLF 6=DBL 7=DRB
// Edges:   0=UR 1=UF 2=UL 3=UB 4=DR 5=DF 6=DL 7=DB 8=FR 9=FL 10=BL 11=BR
// Faces:   0=U 1=R 2=F 3=D 4=L 5=B
// ---------------------------------------------------------------------------

const CORNER_FACELET: number[][] = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET: number[][] = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR: number[][] = [
  [0, 1, 2], [0, 2, 4], [0, 4, 5], [0, 5, 1],
  [3, 2, 1], [3, 4, 2], [3, 5, 4], [3, 1, 5],
];
const EDGE_COLOR: number[][] = [
  [0, 1], [0, 2], [0, 4], [0, 5], [3, 1], [3, 2],
  [3, 4], [3, 5], [2, 1], [2, 4], [5, 4], [5, 1],
];
const FACE_CHARS = "URFDLB";

// The six basic quarter-turn move cubes (Kociemba's definitions).
const BASIC_MOVES: { cp: number[]; co: number[]; ep: number[]; eo: number[] }[] = [
  { // U
    cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  },
  { // R
    cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2],
    ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  },
  { // F
    cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0],
    ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  },
  { // D
    cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  },
  { // L
    cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0],
    ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  },
  { // B
    cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1],
    ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
  },
];

type Cubie = { cp: number[]; co: number[]; ep: number[]; eo: number[] };

function identityCubie(): Cubie {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

// out = a followed by b (Kociemba's multiply convention).
function multiply(a: Cubie, b: Cubie): Cubie {
  const cp = new Array<number>(8), co = new Array<number>(8);
  const ep = new Array<number>(12), eo = new Array<number>(12);
  for (let i = 0; i < 8; i++) {
    cp[i] = a.cp[b.cp[i]];
    co[i] = (a.co[b.cp[i]] + b.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    ep[i] = a.ep[b.ep[i]];
    eo[i] = (a.eo[b.ep[i]] + b.eo[i]) % 2;
  }
  return { cp, co, ep, eo };
}

// The 18 moves: index = axis*3 + (power-1), power 1=CW, 2=half, 3=CCW.
// Axes: 0=U 1=R 2=F 3=D 4=L 5=B.
const MOVE_CUBIES: Cubie[] = [];
for (let axis = 0; axis < 6; axis++) {
  let cur = identityCubie();
  for (let p = 0; p < 3; p++) {
    cur = multiply(cur, BASIC_MOVES[axis]);
    MOVE_CUBIES.push(cur);
  }
}
const MOVE_NAMES = [
  "U", "U2", "U'", "R", "R2", "R'", "F", "F2", "F'",
  "D", "D2", "D'", "L", "L2", "L'", "B", "B2", "B'",
];
// Moves allowed in phase 2 (they preserve orientation and the middle slice).
const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16]; // U,U2,U',D,D2,D',R2,F2,L2,B2
const P2_SET = new Set<number>(P2_MOVES);

// ---------------------------------------------------------------------------
// Facelet string -> cubie cube (brute-force cubie matching, always consistent
// with the facelet/color tables above).
// ---------------------------------------------------------------------------

function faceletToCubie(s: string): Cubie {
  const f = new Array<number>(54);
  for (let i = 0; i < 54; i++) f[i] = FACE_CHARS.indexOf(s[i]);
  const c: Cubie = identityCubie();
  for (let i = 0; i < 8; i++) {
    const g = [f[CORNER_FACELET[i][0]], f[CORNER_FACELET[i][1]], f[CORNER_FACELET[i][2]]];
    for (let j = 0; j < 8; j++) {
      let found = false;
      for (let ori = 0; ori < 3; ori++) {
        if (g[(0 + ori) % 3] === CORNER_COLOR[j][0] &&
            g[(1 + ori) % 3] === CORNER_COLOR[j][1] &&
            g[(2 + ori) % 3] === CORNER_COLOR[j][2]) {
          c.cp[i] = j; c.co[i] = ori; found = true; break;
        }
      }
      if (found) break;
    }
  }
  for (let i = 0; i < 12; i++) {
    const g = [f[EDGE_FACELET[i][0]], f[EDGE_FACELET[i][1]]];
    for (let j = 0; j < 12; j++) {
      if (g[0] === EDGE_COLOR[j][0] && g[1] === EDGE_COLOR[j][1]) { c.ep[i] = j; c.eo[i] = 0; break; }
      if (g[0] === EDGE_COLOR[j][1] && g[1] === EDGE_COLOR[j][0]) { c.ep[i] = j; c.eo[i] = 1; break; }
    }
  }
  return c;
}

// ---------------------------------------------------------------------------
// Coordinates
// ---------------------------------------------------------------------------

function twistCoord(co: number[]): number {
  let a = 0;
  for (let i = 0; i < 7; i++) a = 3 * a + co[i];
  return a;
}
function setTwist(co: number[], a: number): void {
  let sum = 0;
  for (let i = 6; i >= 0; i--) { co[i] = a % 3; sum += co[i]; a = (a / 3) | 0; }
  co[7] = (3 - (sum % 3)) % 3;
}
function flipCoord(eo: number[]): number {
  let a = 0;
  for (let i = 0; i < 11; i++) a = 2 * a + eo[i];
  return a;
}
function setFlip(eo: number[], a: number): void {
  let sum = 0;
  for (let i = 10; i >= 0; i--) { eo[i] = a % 2; sum += eo[i]; a = (a / 2) | 0; }
  eo[11] = (2 - (sum % 2)) % 2;
}

// Binomial coefficients C(n,k) for n <= 12 (0 when n < k).
const CNK: number[][] = [];
for (let n = 0; n <= 12; n++) {
  CNK.push(new Array<number>(13).fill(0));
  CNK[n][0] = 1;
  for (let k = 1; k <= n; k++) CNK[n][k] = CNK[n - 1][k - 1] + CNK[n - 1][k];
}
function cnk(n: number, k: number): number {
  if (k < 0 || n < k || n < 0) return 0;
  return CNK[n][k];
}

// Slice coordinate: rank (0..494) of the set of positions holding the four
// middle-slice edges (8..11). Solved position set {8,9,10,11} ranks to 0.
function sliceCoord(ep: number[]): number {
  let a = 0, x = 0;
  for (let j = 11; j >= 0; j--) {
    if (ep[j] >= 8) { a += cnk(11 - j, x + 1); x++; }
  }
  return a;
}
// All position sets by slice rank, enumerated once (deterministic).
const SLICE_POSITIONS: number[][] = (() => {
  const table = new Array<number[]>(495);
  const pos: number[] = [];
  function rec(start: number, depth: number): void {
    if (depth === 4) {
      // Build an ep whose slice-edge positions are exactly `pos`:
      const e2 = new Array<number>(12);
      let other = 0;
      for (let i = 0; i < 12; i++) e2[i] = pos.includes(i) ? 8 : other++;
      table[sliceCoord(e2)] = [...pos];
      return;
    }
    for (let i = start; i <= 12 - (4 - depth); i++) {
      pos.push(i); rec(i + 1, depth + 1); pos.pop();
    }
  }
  rec(0, 0);
  return table;
})();

// Factorial (Lehmer) rank of a permutation of 0..n-1, and its inverse.
function permRank(p: number[], n: number): number {
  let r = 0;
  for (let i = 0; i < n; i++) {
    let d = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) d++;
    r = r * (n - i) + d;
  }
  return r;
}
function permUnrank(r: number, n: number, out: number[]): void {
  const digits = new Array<number>(n);
  for (let i = n - 1; i >= 0; i--) { digits[i] = r % (n - i); r = ((r / (n - i)) | 0); }
  const avail: number[] = [];
  for (let i = 0; i < n; i++) avail.push(i);
  for (let i = 0; i < n; i++) {
    out[i] = avail[digits[i]];
    avail.splice(digits[i], 1);
  }
}

// ---------------------------------------------------------------------------
// Move tables (generated at startup). Each table is a flat typed array with
// 18 columns, indexed [coord * 18 + move].
// ---------------------------------------------------------------------------

function buildCoordMoveTable(
  size: number,
  makeCubie: (coord: number) => Cubie,
  getCoord: (c: Cubie) => number,
  moves: number[],
): Uint16Array {
  const table = new Uint16Array(size * 18);
  for (let coord = 0; coord < size; coord++) {
    const c = makeCubie(coord);
    for (const m of moves) {
      table[coord * 18 + m] = getCoord(multiply(c, MOVE_CUBIES[m]));
    }
  }
  return table;
}

const ALL_MOVES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];

const twistMove = buildCoordMoveTable(2187,
  (coord) => { const c = identityCubie(); setTwist(c.co, coord); return c; },
  (c) => twistCoord(c.co), ALL_MOVES);
const flipMove = buildCoordMoveTable(2048,
  (coord) => { const c = identityCubie(); setFlip(c.eo, coord); return c; },
  (c) => flipCoord(c.eo), ALL_MOVES);
const sliceMove = buildCoordMoveTable(495,
  (coord) => {
    const c = identityCubie();
    const pos = SLICE_POSITIONS[coord];
    let sliceEdge = 8, other = 0;
    for (let i = 0; i < 12; i++) c.ep[i] = pos.includes(i) ? sliceEdge++ : other++;
    return c;
  },
  (c) => sliceCoord(c.ep), ALL_MOVES);
// Phase 2 tables.
const cornPermMove = buildCoordMoveTable(40320,
  (coord) => { const c = identityCubie(); permUnrank(coord, 8, c.cp); return c; },
  (c) => permRank(c.cp, 8), ALL_MOVES);
const udEdgePermMove = buildCoordMoveTable(40320,
  (coord) => {
    const c = identityCubie();
    const first8 = new Array<number>(8);
    permUnrank(coord, 8, first8);
    for (let i = 0; i < 8; i++) c.ep[i] = first8[i];
    return c;
  },
  (c) => permRank(c.ep.slice(0, 8), 8), P2_MOVES);
const slicePermMove = buildCoordMoveTable(24,
  (coord) => {
    const c = identityCubie();
    const last4 = new Array<number>(4);
    permUnrank(coord, 4, last4);
    for (let i = 0; i < 4; i++) c.ep[8 + i] = last4[i] + 8;
    return c;
  },
  (c) => permRank(c.ep.slice(8, 12).map((e) => e - 8), 4), P2_MOVES);

// ---------------------------------------------------------------------------
// Pruning tables: BFS distances over combined coordinates. 255 = unvisited.
// ---------------------------------------------------------------------------

function bfsPruning(
  sizeA: number, sizeB: number,
  tableA: Uint16Array, tableB: Uint16Array,
  moves: number[],
): Uint8Array {
  const size = sizeA * sizeB;
  const dist = new Uint8Array(size).fill(255);
  const queue = new Int32Array(size);
  let head = 0, tail = 0;
  dist[0] = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const idx = queue[head++];
    const a = (idx / sizeB) | 0;
    const b = idx - a * sizeB;
    const d = dist[idx] + 1;
    const aRow = a * 18, bRow = b * 18;
    for (const m of moves) {
      const na = tableA[aRow + m];
      const nb = tableB[bRow + m];
      const nidx = na * sizeB + nb;
      if (dist[nidx] === 255) {
        dist[nidx] = d;
        queue[tail++] = nidx;
      }
    }
  }
  return dist;
}

// Phase 1 pruning: (slice, twist), (slice, flip) and (twist, flip).
const pruneSliceTwist = bfsPruning(495, 2187, sliceMove, twistMove, ALL_MOVES);
const pruneSliceFlip = bfsPruning(495, 2048, sliceMove, flipMove, ALL_MOVES);
const pruneTwistFlip = bfsPruning(2187, 2048, twistMove, flipMove, ALL_MOVES);
// Phase 2 pruning: (corner perm, slice perm) and (UD edge perm, slice perm).
const pruneCornSliceP = bfsPruning(40320, 24, cornPermMove, slicePermMove, P2_MOVES);
const pruneEdgeSliceP = bfsPruning(40320, 24, udEdgePermMove, slicePermMove, P2_MOVES);

// ---------------------------------------------------------------------------
// Search. Phase 1 (IDA*, exact-depth enumeration, depths ascending) brings the
// cube into the subgroup <U,D,R2,F2,L2,B2>; phase 2 (IDA*) then finds the
// shortest completion for each phase-1 solution. The best total is kept and
// the search continues while the deterministic node budget lasts, so the
// result improves on a first-solution two-phase solver.
// ---------------------------------------------------------------------------

const NODE_BUDGET_PER_CUBE = 12000000;
const MAX_PHASE1_DEPTH = 12;

let nodesUsed = 0;
let budgetExhausted = false;
let bestLen = 0;
let bestMoves: number[] | null = null;
const path1: number[] = [];
const path2: number[] = [];

function phase2DFS(corn: number, edge: number, sp: number, depth: number, prevAxis: number): boolean {
  nodesUsed++;
  if (nodesUsed > NODE_BUDGET_PER_CUBE) { budgetExhausted = true; return false; }
  const h1 = pruneCornSliceP[corn * 24 + sp];
  const h2 = pruneEdgeSliceP[edge * 24 + sp];
  const h = h1 > h2 ? h1 : h2;
  if (h > depth) return false;
  if (depth === 0) return h === 0;
  for (const m of P2_MOVES) {
    const axis = (m / 3) | 0;
    if (axis === prevAxis || axis === prevAxis + 3) continue;
    path2.push(m);
    if (phase2DFS(
      cornPermMove[corn * 18 + m],
      udEdgePermMove[edge * 18 + m],
      slicePermMove[sp * 18 + m],
      depth - 1, axis)) {
      return true;
    }
    path2.pop();
    if (budgetExhausted) return false;
  }
  return false;
}

// Called when phase 1 reaches its goal at exactly the target depth.
function processPhase1Solution(start: Cubie, d1: number): void {
  // If the last phase-1 move is itself a phase-2 move, the same overall
  // solution is reachable from the one-shorter phase-1 prefix (already
  // processed at an earlier depth), so skip the duplicate work.
  if (d1 > 0 && P2_SET.has(path1[d1 - 1])) return;
  let c = start;
  for (let i = 0; i < d1; i++) c = multiply(c, MOVE_CUBIES[path1[i]]);
  const corn = permRank(c.cp, 8);
  const edge = permRank(c.ep.slice(0, 8), 8);
  const sp = permRank(c.ep.slice(8, 12).map((e) => e - 8), 4);
  const h1 = pruneCornSliceP[corn * 24 + sp];
  const h2 = pruneEdgeSliceP[edge * 24 + sp];
  const h = h1 > h2 ? h1 : h2;
  for (let d2 = h; d1 + d2 < bestLen; d2++) {
    path2.length = 0;
    const prevAxis = d1 > 0 ? ((path1[d1 - 1] / 3) | 0) : -1;
    if (phase2DFS(corn, edge, sp, d2, prevAxis)) {
      bestLen = d1 + d2;
      bestMoves = path1.slice(0, d1).concat(path2.slice(0, d2));
      return;
    }
    if (budgetExhausted) return;
  }
}

function phase1DFS(start: Cubie, tw: number, fl: number, sl: number, depth: number, prevAxis: number): void {
  nodesUsed++;
  if (nodesUsed > NODE_BUDGET_PER_CUBE) { budgetExhausted = true; return; }
  const hT = pruneSliceTwist[sl * 2187 + tw];
  const hF = pruneSliceFlip[sl * 2048 + fl];
  const hX = pruneTwistFlip[tw * 2048 + fl];
  const h = Math.max(hT, hF, hX);
  if (h > depth) return;
  if (depth === 0) {
    processPhase1Solution(start, path1.length);
    return;
  }
  for (let m = 0; m < 18; m++) {
    const axis = (m / 3) | 0;
    if (axis === prevAxis || axis === prevAxis + 3) continue;
    path1.push(m);
    phase1DFS(start,
      twistMove[tw * 18 + m],
      flipMove[fl * 18 + m],
      sliceMove[sl * 18 + m],
      depth - 1, axis);
    path1.pop();
    if (budgetExhausted) return;
  }
}

function solveCube(start: Cubie): number[] {
  nodesUsed = 0;
  budgetExhausted = false;
  bestLen = 99;
  bestMoves = null;
  path1.length = 0;
  path2.length = 0;
  const tw = twistCoord(start.co);
  const fl = flipCoord(start.eo);
  const sl = sliceCoord(start.ep);
  const hT = pruneSliceTwist[sl * 2187 + tw];
  const hF = pruneSliceFlip[sl * 2048 + fl];
  const hX = pruneTwistFlip[tw * 2048 + fl];
  const h0 = Math.max(hT, hF, hX);
  if (h0 === 0) {
    processPhase1Solution(start, 0);
  }
  for (let d1 = Math.max(h0, 1); d1 <= MAX_PHASE1_DEPTH && d1 < bestLen && !budgetExhausted; d1++) {
    phase1DFS(start, tw, fl, sl, d1, -1);
    if (bestLen <= d1 + 1) break; // deeper phase 1 cannot improve anymore
  }
  return bestMoves === null ? [] : bestMoves;
}

// Merge adjacent same-face moves and drop cancellations (pure algebra on the
// finished sequence; can only shorten it).
function mergeMoves(moves: number[]): number[] {
  let arr = moves.map((m) => ({ axis: (m / 3) | 0, power: (m % 3) + 1 }));
  for (;;) {
    const out: { axis: number; power: number }[] = [];
    let changed = false;
    for (const mv of arr) {
      const last = out[out.length - 1];
      if (last && last.axis === mv.axis) {
        last.power = (last.power + mv.power) % 4;
        changed = true;
      } else {
        out.push({ axis: mv.axis, power: mv.power });
      }
    }
    const filtered = out.filter((mv) => mv.power !== 0);
    if (filtered.length !== out.length) changed = true;
    arr = filtered;
    if (!changed) break;
  }
  return arr.map((mv) => mv.axis * 3 + (mv.power - 1));
}

function solveFaceletString(s: string): string {
  const cubie = faceletToCubie(s);
  const moves = mergeMoves(solveCube(cubie));
  return moves.map((m) => MOVE_NAMES[m]).join(" ");
}

// ---------------------------------------------------------------------------
// I/O adapter. The primary source is the grader layout (see runGraderLayout
// below). When it is absent or yields no instance, instances are gathered
// from the first fallback source that yields any, in this order:
//   1. argv[2]: a file, or a directory (its *.txt files, sorted by name)
//   2. ./cube.txt in the working directory
//   3. *.txt files directly in the working directory containing a facelet
//      token (sorted by name)
//   4. subdirectories of the working directory each containing cube.txt
//   5. stdin (read to EOF)
// Each fallback instance remembers an optional solution.txt path (written
// when the instance came from a cube.txt file).
// ---------------------------------------------------------------------------

type Instance = { facelets: string; solutionPath: string | null };
const TOKEN_RE = /[URFDLB]{54}/g;

function extractTokens(content: string): string[] {
  const out: string[] = [];
  let m: RegExpExecArray | null;
  TOKEN_RE.lastIndex = 0;
  while ((m = TOKEN_RE.exec(content)) !== null) out.push(m[0]);
  return out;
}

function readFileSafe(p: string): string | null {
  try { return fs.readFileSync(p, "utf8"); } catch { return null; }
}
function isFile(p: string): boolean {
  try { return fs.statSync(p).isFile(); } catch { return false; }
}
function isDir(p: string): boolean {
  try { return fs.statSync(p).isDirectory(); } catch { return false; }
}
function listDir(p: string): string[] {
  try { return fs.readdirSync(p).sort(); } catch { return []; }
}

// ---------------------------------------------------------------------------
// Grader layout (primary): $MAKEFUN_INPUT_DIR (default /input) holds one
// subdirectory per instance id (sorted), each with a cube.txt containing the
// 54-char facelet string. For every id, the solution is written to
// $MAKEFUN_OUTPUT_DIR (default /output) as <id>/solution.txt (created with
// parents). An id whose cube.txt yields no token, or whose cube fails to
// solve, gets an empty solution.txt (counts as unanswered) instead of
// aborting the whole run. Solutions are also printed to stdout, one per id.
// Returns true when the layout was present and produced at least one
// instance; false means the caller should use the fallback chain.
// ---------------------------------------------------------------------------
function runGraderLayout(): boolean {
  const inputDir = process.env.MAKEFUN_INPUT_DIR ?? "/input";
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
  if (!isDir(inputDir)) return false;
  const jobs: { id: string; facelets: string | null }[] = [];
  for (const id of listDir(inputDir)) {
    if (!isDir(path.join(inputDir, id))) continue;
    const content = readFileSafe(path.join(inputDir, id, "cube.txt"));
    const tokens = content === null ? [] : extractTokens(content);
    jobs.push({ id, facelets: tokens.length > 0 ? tokens[0] : null });
  }
  if (!jobs.some((j) => j.facelets !== null)) return false;
  const lines: string[] = [];
  for (const job of jobs) {
    let sol = "";
    if (job.facelets !== null) {
      try { sol = solveFaceletString(job.facelets); } catch { sol = ""; }
    }
    lines.push(sol);
    try {
      fs.mkdirSync(path.join(outputDir, job.id), { recursive: true });
      fs.writeFileSync(path.join(outputDir, job.id, "solution.txt"), sol + "\n");
    } catch { /* ignore */ }
  }
  process.stdout.write(lines.join("\n") + "\n");
  return true;
}

function instancesFromFile(filePath: string): Instance[] {
  const content = readFileSafe(filePath);
  if (content === null) return [];
  const sol = path.basename(filePath) === "cube.txt"
    ? path.join(path.dirname(filePath), "solution.txt")
    : null;
  return extractTokens(content).map((t) => ({ facelets: t, solutionPath: sol }));
}

function gatherInstances(): Instance[] {
  const cwd = process.cwd();
  const arg = process.argv[2];
  // 1. argv[2]
  if (arg) {
    if (isFile(arg)) {
      const inst = instancesFromFile(arg);
      if (inst.length > 0) return inst;
    } else if (isDir(arg)) {
      const inst: Instance[] = [];
      for (const name of listDir(arg)) {
        if (name.toLowerCase().endsWith(".txt")) {
          inst.push(...instancesFromFile(path.join(arg, name)));
        }
      }
      if (inst.length > 0) return inst;
    }
  }
  // 2. ./cube.txt
  {
    const inst = instancesFromFile(path.join(cwd, "cube.txt"));
    if (inst.length > 0) return inst;
  }
  // 3. *.txt in the working directory
  {
    const inst: Instance[] = [];
    for (const name of listDir(cwd)) {
      if (name === "solution.txt") continue;
      if (name.toLowerCase().endsWith(".txt") && isFile(path.join(cwd, name))) {
        inst.push(...instancesFromFile(path.join(cwd, name)));
      }
    }
    if (inst.length > 0) return inst;
  }
  // 4. subdirectories each containing cube.txt
  {
    const inst: Instance[] = [];
    for (const name of listDir(cwd)) {
      const sub = path.join(cwd, name);
      if (isDir(sub) && isFile(path.join(sub, "cube.txt"))) {
        inst.push(...instancesFromFile(path.join(sub, "cube.txt")));
      }
    }
    if (inst.length > 0) return inst;
  }
  // 5. stdin
  {
    let content: string | null = null;
    try { content = fs.readFileSync(0, "utf8"); } catch { content = null; }
    if (content) {
      return extractTokens(content).map((t) => ({ facelets: t, solutionPath: null }));
    }
  }
  return [];
}

function main(): void {
  if (runGraderLayout()) return;
  const instances = gatherInstances();
  if (instances.length === 0) return; // empty input: exit 0 quietly
  const lines: string[] = [];
  const bySolutionPath = new Map<string, string[]>();
  for (const inst of instances) {
    const sol = solveFaceletString(inst.facelets);
    lines.push(sol);
    if (inst.solutionPath !== null) {
      const arr = bySolutionPath.get(inst.solutionPath) ?? [];
      arr.push(sol);
      bySolutionPath.set(inst.solutionPath, arr);
    }
  }
  process.stdout.write(lines.join("\n") + "\n");
  for (const [solPath, solLines] of bySolutionPath) {
    try { fs.writeFileSync(solPath, solLines.join("\n") + "\n"); } catch { /* ignore */ }
  }
}

main();
