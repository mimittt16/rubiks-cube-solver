// rubiks-cube-solver — a from-scratch Kociemba two-phase solver.
// Written fresh for the make.fun rubiks-cube-solver-01 bounty.
// Node 22, no dependencies, no network, fully deterministic:
// every budget is a fixed node count; the wall clock is never read.
// Reads /input/i001..i010/cube.txt, writes /output/<id>/solution.txt.
// (MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR override the directories.)
'use strict';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';


// cube.js — my own cubie model for the 3x3x3, derived from facelet geometry.
// Faces in order U,R,F,D,L,B; facelet i of face f is index 9*f+i (row-major as seen
// from outside, U up for the side faces, F at the bottom of U's picture and at the
// top of D's). A move is a clockwise quarter turn of a face as seen looking at it.
// Basic move tables are DERIVED here from 3D geometry (not copied from anywhere):
// each facelet has a 3D position + outward normal; a face turn rotates the layer
// by -90 degrees about the face normal (right-hand rule). The cubie tables come
// from applying the facelet permutation to a solved cube and reading cubie state.

// ---- facelet 3D geometry (from the net) ----
// For each face, facelets 1..9 (row-major as seen from outside):
//   U: y=+1, x -1..1 left->right, z -1..1 back->front (F at bottom of picture)
//   D: y=-1, x -1..1, z +1..1 front->back (F at top of picture)
//   F: z=+1, x -1..1, y +1..-1 top->bottom
//   B: z=-1, x +1..-1 (seen from behind), y +1..-1
//   R: x=+1, z -1..1 back->front (seen from the right), y +1..-1
//   L: x=-1, z +1..-1 front->back (seen from the left), y +1..-1
const FACE_AXES = [
  // [normal axis, normal sign, row axis, row dir, col axis, col dir]
  // U: normal +y; rows go back->front (z -1..1); cols left->right (x -1..1)
  { n: [0, 1, 0], row: [0, 0, 1], col: [1, 0, 0] },
  // R: normal +x; rows top->bottom (y +1..-1); cols front->back (z +1..-1)
  // (picture's left column is the front edge, adjacent to F3)
  { n: [1, 0, 0], row: [0, -1, 0], col: [0, 0, -1] },
  // F: normal +z; rows top->bottom (y +1..-1); cols left->right (x -1..1)
  { n: [0, 0, 1], row: [0, -1, 0], col: [1, 0, 0] },
  // D: normal -y; rows front->back (z +1..-1); cols left->right (x -1..1)
  { n: [0, -1, 0], row: [0, 0, -1], col: [1, 0, 0] },
  // L: normal -x; rows top->bottom (y +1..-1); cols back->front (z -1..1)
  // (picture's left column is the back edge, adjacent to B3)
  { n: [-1, 0, 0], row: [0, -1, 0], col: [0, 0, 1] },
  // B: normal -z; rows top->bottom (y +1..-1); cols right->left (x +1..-1)
  { n: [0, 0, -1], row: [0, -1, 0], col: [-1, 0, 0] },
];
const FACES = 'URFDLB';

// facelet i: { pos:[x,y,z], nor:[x,y,z] }
const FACELETS = [];
for (let f = 0; f < 6; f++) {
  const a = FACE_AXES[f];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
    const pos = [0, 0, 0], nor = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      pos[k] = a.n[k] + (r - 1) * a.row[k] + (c - 1) * a.col[k];
      nor[k] = a.n[k];
    }
    FACELETS.push({ pos, nor, index: 9 * f + r * 3 + c });
  }
}

// Rotate vector v by -90 deg about axis a (a is a unit axis vector, right-hand rule):
// R_{-90}(v) = (v . a) a - (v - (v . a) a) rotated... use: -90 deg about a equals
// +90 deg about -a. +90 about unit axis a: v -> (v.a)a + (a x v).
function rotNeg90(v, a) {
  // rotate by -90 about a == rotate by +90 about -a == (v.(-a))(-a) + ((-a) x v)
  const na = [-a[0], -a[1], -a[2]];
  const dot = v[0] * na[0] + v[1] * na[1] + v[2] * na[2];
  const cr = [
    na[1] * v[2] - na[2] * v[1],
    na[2] * v[0] - na[0] * v[2],
    na[0] * v[1] - na[1] * v[0],
  ];
  return [dot * na[0] + cr[0], dot * na[1] + cr[1], dot * na[2] + cr[2]];
}

function key3(v) { return v.join(','); }

// For each face, the facelet permutation of a clockwise quarter turn.
// perm[i] = index of the facelet that moves INTO slot i (so newState[i] = oldState[perm[i]]).
const FACE_PERM = [];
for (let f = 0; f < 6; f++) {
  const a = FACE_AXES[f];
  const axis = a.n;
  const byPosNor = new Map();
  for (const fl of FACELETS) byPosNor.set(key3(fl.pos) + '|' + key3(fl.nor), fl.index);
  const perm = new Array(54);
  for (let i = 0; i < 54; i++) {
    const fl = FACELETS[i];
    // is this facelet in the turning layer? layer = facelets whose pos is on the face plane
    const onLayer = fl.pos[0] * axis[0] + fl.pos[1] * axis[1] + fl.pos[2] * axis[2] === 1;
    if (!onLayer) { perm[i] = i; continue; }
    const np = rotNeg90(fl.pos, axis);
    const nn = rotNeg90(fl.nor, axis);
    const j = byPosNor.get(key3(np) + '|' + key3(nn));
    if (j === undefined) throw new Error('facelet mapping failed');
    perm[j] = i; // facelet i moves to slot j  =>  newState[j] = oldState[i]
  }
  FACE_PERM.push(perm);
}

// ---- cubie conversion (corner/edge facelet positions, from the net) ----
// Corners (positions, facelets in U/D-first order): URF UFL ULB UBR DFR DLF DBL DRB
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
// Edges: UR UF UL UB DR DF DL DB FR FL BL BR
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function faceletsToCubie(s) {
  // s: 54-char string of face letters. Returns {cp,co,ep,eo} or null if invalid.
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  const seenC = new Set(), seenE = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const c0 = s[CORNER_FACELET[i][ori]];
    const c1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const c2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === c0 && cc[1] === c1 && cc[2] === c2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j); cp[i] = j; co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j); ep[i] = j; eo[i] = o;
  }
  return { cp, co, ep, eo };
}

function cubieToFacelets(c) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++)
    for (let n = 0; n < 3; n++)
      out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  for (let i = 0; i < 12; i++)
    for (let n = 0; n < 2; n++)
      out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  return out.join('');
}

const SOLVED_FACELETS = 'UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB';

// Apply a facelet permutation to a facelet string.
function applyFacePerm(s, perm) {
  const out = new Array(54);
  for (let i = 0; i < 54; i++) out[i] = s[perm[i]];
  return out.join('');
}

// Derive the 6 basic cubie moves: apply the facelet turn to the solved cube,
// convert to cubie form. A basic move record: {cp, co, ep, eo} meaning
// newCp[to] = oldCp[from] with orientation added — stored as the permutation
// P where applying the move maps cubie state c to c' with
// c'.cp[to] = c.cp[P.cp[to]], c'.co[to] = (c.co[P.cp[to]] + P.co[to]) % 3, etc.
function deriveBasic() {
  const moves = [];
  for (let f = 0; f < 6; f++) {
    const after = faceletsToCubie(applyFacePerm(SOLVED_FACELETS, FACE_PERM[f]));
    if (!after) throw new Error('derivation failed for face ' + FACES[f]);
    // after.cp[to] = the cubie now at position `to`. The cubie that started at
    // position p is now at position to where after.cp[to] === p. So the move's
    // permutation (as "from" indices): from[to] = after.cp[to].
    // Orientation: the cubie at `to` has orientation after.co[to].
    moves.push({ cp: after.cp.slice(), co: after.co.slice(), ep: after.ep.slice(), eo: after.eo.slice() });
  }
  return moves;
}

const BASIC = deriveBasic();

// Apply a basic move (by face 0..5) to a cubie state, `times` quarter turns.
function applyBasic(c, face, times) {
  const m = BASIC[face];
  for (let k = 0; k < times; k++) {
    const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
    for (let to = 0; to < 8; to++) { const from = m.cp[to]; cp[to] = c.cp[from]; co[to] = (c.co[from] + m.co[to]) % 3; }
    for (let to = 0; to < 12; to++) { const from = m.ep[to]; ep[to] = c.ep[from]; eo[to] = (c.eo[from] + m.eo[to]) % 2; }
    c.cp = cp; c.co = co; c.ep = ep; c.eo = eo;
  }
  return c;
}

// Move numbering: m = face*3 + power (power 0 = quarter, 1 = half, 2 = counter-quarter).
function applyMove(c, m) { return applyBasic(c, (m / 3) | 0, (m % 3) + 1); }

function clone(c) { return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() }; }
function solved() { return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }; }
function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
function parseMoves(text) {
  const out = [];
  for (const tok of text.split(/\s+/)) {
    if (tok === '') continue;
    const mm = /^([URFDLB])([2']?)$/.exec(tok);
    if (mm === null) return null;
    out.push(FACES.indexOf(mm[1]) * 3 + (mm[2] === '' ? 0 : mm[2] === '2' ? 1 : 2));
  }
  return out;
}

// coords.js — Kociemba coordinates + move tables, all derived from cube.js.
// Coordinates:
//   twist 0..2186: base-3 index of co[0..6] (co[7] follows from sum%3==0)
//   flip  0..2047: base-2 index of eo[0..10]
//   slice 0..11879: positions of the 4 slice edges (ep values 8..11) among 12
//          slots (combination index 0..494) x their permutation (0..23)
//   corner 0..20159 (URFtoDLF): positions of corners 0..5 among 8 slots,
//          factorial number system with bases 8,7,6,5,4,3
//   edge 0..20159 (URtoDF): positions of UD edges 0..5 among the 8 UD slots
//          (phase-2 only: UD edges stay in UD slots under G1 moves)
// Move tables are built by applying moves to representative cubie states.

const N_TWIST = 2187, N_FLIP = 2048, N_SLICE = 11880, N_CORNER = 20160, N_EDGE = 20160;
// Phase-2 moves (G1 = <U,D,R2,L2,F2,B2>): U,U2,U',D,D2,D',R2,L2,F2,B2
const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

// ---- twist ----
function twistIdx(co) {
  let t = 0;
  for (let i = 0; i < 7; i++) t = t * 3 + co[i];
  return t;
}
function coFromTwist(t) {
  const co = new Array(8).fill(0);
  let s = 0;
  for (let i = 6; i >= 0; i--) { co[i] = t % 3; s += co[i]; t = (t / 3) | 0; }
  co[7] = (3 - (s % 3)) % 3;
  return co;
}
// ---- flip ----
function flipIdx(eo) {
  let f = 0;
  for (let i = 0; i < 11; i++) f = f * 2 + eo[i];
  return f;
}
function eoFromFlip(f) {
  const eo = new Array(12).fill(0);
  let s = 0;
  for (let i = 10; i >= 0; i--) { eo[i] = f % 2; s += eo[i]; f = (f / 2) | 0; }
  eo[11] = s % 2;
  return eo;
}
// ---- combinations: C(n,k) table + combination index ----
const C = [];
for (let n = 0; n <= 12; n++) {
  C[n] = [];
  for (let k = 0; k <= 12; k++) {
    if (k === 0 || k === n) C[n][k] = 1;
    else if (k > n) C[n][k] = 0;
    else C[n][k] = C[n - 1][k - 1] + C[n - 1][k];
  }
}
// combination index of a sorted 4-subset of {0..11}: sum over elements C(pos, rank)
function combIdx(sorted4) {
  let idx = 0;
  for (let i = 0; i < 4; i++) idx += C[sorted4[i]][i + 1];
  return idx;
}
function combFromIdx(idx) {
  const out = [];
  let need = 4, v = 11;
  while (need > 0) {
    if (idx >= C[v][need]) { idx -= C[v][need]; out.unshift(v); need--; }
    v--;
  }
  return out;
}
// permutation rank (Lehmer) of an array of distinct values 0..n-1
function permRank(a) {
  let r = 0;
  const used = new Array(a.length).fill(false);
  for (let i = 0; i < a.length; i++) {
    let c = 0;
    for (let v = 0; v < a[i]; v++) if (!used[v]) c++;
    r = r * (a.length - i) + c;
    used[a[i]] = true;
  }
  return r;
}
function permFromRank(r, n) {
  const avail = [...Array(n).keys()];
  const out = [];
  for (let i = 0; i < n; i++) {
    const f = fact(n - 1 - i);
    const k = (r / f) | 0;
    r %= f;
    out.push(avail.splice(k, 1)[0]);
  }
  return out;
}
function fact(n) { let f = 1; for (let i = 2; i <= n; i++) f *= i; return f; }

// The slice coordinate's solved value: slice edges (8..11) at positions
// 8..11 gives combIdx 494, permRank 0, so 494*24 = 11856 (NOT 0: index 0
// is slice edges at positions 0..3, a non-G1 state).
// ---- slice: positions of slice edges (values 8..11) + their order ----
function sliceIdx(ep) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  const order = pos.map((p) => ep[p] - 8); // which slice edge sits at each position, in position order
  return combIdx(pos) * 24 + permRank(order);
}
function epFromSlice(s) {
  const perm = permFromRank(s % 24, 4);
  const pos = combFromIdx((s / 24) | 0);
  const ep = new Array(12);
  const rest = [0, 1, 2, 3, 4, 5, 6, 7];
  let ri = 0;
  for (let i = 0; i < 12; i++) {
    if (pos.includes(i)) ep[i] = 8 + perm[pos.indexOf(i)];
    else ep[i] = rest[ri++];
  }
  return ep;
}
// The slice coordinate's solved value: slice edges (8..11) at positions
// 8..11 gives combIdx 494, permRank 0, so 494*24 = 11856 (NOT 0: index 0
// is slice edges at positions 0..3, a non-G1 state).
const SLICE_SOLVED = 11856;
// ---- corner coord (URFtoDLF): positions of corners 0..5 among 8 slots ----
function cornerIdx(cp) {
  const pos = [0, 0, 0, 0, 0, 0];
  for (let i = 0; i < 8; i++) if (cp[i] < 6) pos[cp[i]] = i;
  // factorial number system, bases 8,7,6,5,4,3
  let idx = 0;
  const used = new Array(8).fill(false);
  for (let i = 0; i < 6; i++) {
    let c = 0;
    for (let v = 0; v < pos[i]; v++) if (!used[v]) c++;
    idx = idx * (8 - i) + c;
    used[pos[i]] = true;
  }
  return idx;
}
function cpFromCorner(idx) {
  const avail = [...Array(8).keys()];
  const pos = new Array(6);
  let rest = idx;
  for (let i = 0; i < 6; i++) {
    let div = 1;
    for (let j = i + 1; j < 6; j++) div *= (8 - j);
    const k = (rest / div) | 0;
    rest %= div;
    pos[i] = avail.splice(k, 1)[0];
  }
  const cp = new Array(8);
  const rem = avail; // the 2 untracked corners, ascending
  let ri = 0;
  const inv = new Array(8);
  for (let i = 0; i < 6; i++) inv[pos[i]] = i;
  for (let p = 0; p < 8; p++) {
    if (inv[p] !== undefined) cp[p] = inv[p];
    else cp[p] = 6 + ri++;
  }
  return cp;
}
// ---- edge coord (URtoDF): positions of UD edges 0..5 among the 8 UD slots ----
function edgeIdx(ep) {
  const pos = [0, 0, 0, 0, 0, 0];
  for (let i = 0; i < 8; i++) if (ep[i] < 6) pos[ep[i]] = i;
  let idx = 0;
  const used = new Array(8).fill(false);
  for (let i = 0; i < 6; i++) {
    let c = 0;
    for (let v = 0; v < pos[i]; v++) if (!used[v]) c++;
    idx = idx * (8 - i) + c;
    used[pos[i]] = true;
  }
  return idx;
}
function epFromEdge(idx) {
  const avail = [...Array(8).keys()];
  const pos = new Array(6);
  let rest = idx;
  for (let i = 0; i < 6; i++) {
    let div = 1;
    for (let j = i + 1; j < 6; j++) div *= (8 - j);
    const k = (rest / div) | 0;
    rest %= div;
    pos[i] = avail.splice(k, 1)[0];
  }
  const ep = new Array(12);
  const rem = avail;
  let ri = 0;
  const inv = new Array(8);
  for (let i = 0; i < 6; i++) inv[pos[i]] = i;
  for (let p = 0; p < 8; p++) {
    if (inv[p] !== undefined) ep[p] = inv[p];
    else ep[p] = 6 + ri++;
  }
  for (let p = 8; p < 12; p++) ep[p] = p; // slice edges solved
  return ep;
}
// permutation parity of an array (0 even, 1 odd)
function parityOf(a) {
  let inv = 0;
  for (let i = 0; i < a.length; i++) for (let j = i + 1; j < a.length; j++) if (a[i] > a[j]) inv++;
  return inv % 2;
}
// slice permutation (order of the 4 slice edges among the slice slots): 0..23
function slicePerm(ep) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  return permRank(pos.map((p) => ep[p] - 8));
}

// ---- move tables (built once at load) ----
function buildTwistMove() {
  const t = new Uint16Array(N_TWIST * 18);
  for (let v = 0; v < N_TWIST; v++) {
    const co = coFromTwist(v);
    for (let m = 0; m < 18; m++) {
      const c = { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: co.slice(), ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: new Array(12).fill(0) };
      applyMove(c, m);
      t[v * 18 + m] = twistIdx(c.co);
    }
  }
  return t;
}
function buildFlipMove() {
  const t = new Uint16Array(N_FLIP * 18);
  for (let v = 0; v < N_FLIP; v++) {
    const eo = eoFromFlip(v);
    for (let m = 0; m < 18; m++) {
      const c = { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: new Array(8).fill(0), ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: eo.slice() };
      applyMove(c, m);
      t[v * 18 + m] = flipIdx(c.eo);
    }
  }
  return t;
}
function buildSliceMove() {
  const t = new Uint16Array(N_SLICE * 18);
  for (let v = 0; v < N_SLICE; v++) {
    const ep = epFromSlice(v);
    for (let m = 0; m < 18; m++) {
      const c = { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: new Array(8).fill(0), ep: ep.slice(), eo: new Array(12).fill(0) };
      applyMove(c, m);
      t[v * 18 + m] = sliceIdx(c.ep);
    }
  }
  return t;
}
function buildCornerMove() {
  const t = new Uint16Array(N_CORNER * 10);
  for (let v = 0; v < N_CORNER; v++) {
    const cp = cpFromCorner(v);
    for (let j = 0; j < 10; j++) {
      const c = { cp: cp.slice(), co: new Array(8).fill(0), ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: new Array(12).fill(0) };
      applyMove(c, P2_MOVES[j]);
      t[v * 10 + j] = cornerIdx(c.cp);
    }
  }
  return t;
}
function buildEdgeMove() {
  const t = new Uint16Array(N_EDGE * 10);
  for (let v = 0; v < N_EDGE; v++) {
    const ep = epFromEdge(v);
    for (let j = 0; j < 10; j++) {
      const c = { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: new Array(8).fill(0), ep: ep.slice(), eo: new Array(12).fill(0) };
      applyMove(c, P2_MOVES[j]);
      t[v * 10 + j] = edgeIdx(c.ep);
    }
  }
  return t;
}
// slice permutation move table under phase-2 moves (24 x 10)
function buildSlicePermMove() {
  const t = new Uint8Array(24 * 10);
  for (let v = 0; v < 24; v++) {
    // representative: slice edges in the order of perm v, at slice slots 8..11
    const perm = permFromRank(v, 4);
    const ep = [0, 1, 2, 3, 4, 5, 6, 7, 8 + perm[0], 8 + perm[1], 8 + perm[2], 8 + perm[3]];
    for (let j = 0; j < 10; j++) {
      const c = { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: new Array(8).fill(0), ep: ep.slice(), eo: new Array(12).fill(0) };
      applyMove(c, P2_MOVES[j]);
      t[v * 10 + j] = slicePerm(c.ep);
    }
  }
  return t;
}

// prune.js — BFS pruning tables for the two-phase search.
//   twistFlip: (twist, flip) depth, 2187 x 2048, 18 moves. Max depth 8.
//   sliceDepth: slice depth, 11880, 18 moves.
//   cornerParity / edgeParity: (coord, parity) depth, 20160 x 2, 10 G1 moves.
//   cornerSlice / edgeSlice: (coord, slicePerm) depth, 20160 x 24, 10 G1 moves.
// Parity flips on quarter turns (U, U', D, D'); half turns keep it.

const P2_QUARTER = [1, 0, 1, 1, 0, 1, 0, 0, 0, 0]; // index into P2_MOVES

function bfsTwistFlip(twM, flM) {
  const N = N_TWIST * N_FLIP;
  const depth = new Int8Array(N).fill(-1);
  const q = new Uint32Array(N);
  depth[0] = 0; q[0] = 0;
  let head = 0, tail = 1, maxd = 0;
  while (head < tail) {
    const s = q[head++];
    const d = depth[s];
    const tw = (s / N_FLIP) | 0, fl = s - tw * N_FLIP;
    for (let m = 0; m < 18; m++) {
      const s2 = twM[tw * 18 + m] * N_FLIP + flM[fl * 18 + m];
      if (depth[s2] < 0) { depth[s2] = d + 1; if (d + 1 > maxd) maxd = d + 1; q[tail++] = s2; }
    }
  }
  return { depth, maxd, visited: tail };
}
function bfsSliceFlip(slM, flM) {
  // (slice, flip): 11880 x 2048. Stronger phase-1 heuristic than slice alone.
  const N = N_SLICE * N_FLIP;
  const depth = new Int8Array(N).fill(-1);
  const q = new Uint32Array(N);
  const START = SLICE_SOLVED * N_FLIP + 0;
  depth[START] = 0; q[0] = START;
  let head = 0, tail = 1, maxd = 0;
  while (head < tail) {
    const s = q[head++];
    const d = depth[s];
    const sl = (s / N_FLIP) | 0, fl = s - sl * N_FLIP;
    for (let m = 0; m < 18; m++) {
      const s2 = slM[sl * 18 + m] * N_FLIP + flM[fl * 18 + m];
      if (depth[s2] < 0) { depth[s2] = d + 1; if (d + 1 > maxd) maxd = d + 1; q[tail++] = s2; }
    }
  }
  return { depth, maxd, visited: tail };
}
function bfsSlice(slM) {
  const depth = new Int8Array(N_SLICE).fill(-1);
  const q = new Uint16Array(N_SLICE);
  depth[SLICE_SOLVED] = 0; q[0] = SLICE_SOLVED;
  let head = 0, tail = 1, maxd = 0;
  while (head < tail) {
    const s = q[head++];
    const d = depth[s];
    for (let m = 0; m < 18; m++) {
      const s2 = slM[s * 18 + m];
      if (depth[s2] < 0) { depth[s2] = d + 1; if (d + 1 > maxd) maxd = d + 1; q[tail++] = s2; }
    }
  }
  return { depth, maxd, visited: tail };
}
function bfsParity(moveTable) {
  // moveTable: 20160 x 10 (corner or edge coord moves under G1)
  const N = N_CORNER * 2;
  const depth = new Int8Array(N).fill(-1);
  const q = new Uint32Array(N);
  depth[0] = 0; q[0] = 0;
  let head = 0, tail = 1, maxd = 0;
  while (head < tail) {
    const s = q[head++];
    const d = depth[s];
    const c = (s / 2) | 0, p = s % 2;
    for (let j = 0; j < 10; j++) {
      const s2 = moveTable[c * 10 + j] * 2 + (p ^ P2_QUARTER[j]);
      if (depth[s2] < 0) { depth[s2] = d + 1; if (d + 1 > maxd) maxd = d + 1; q[tail++] = s2; }
    }
  }
  return { depth, maxd, visited: tail };
}
function bfsCoordSlice(moveTable, spM) {
  // (coord, slicePerm): 20160 x 24
  const N = N_CORNER * 24;
  const depth = new Int8Array(N).fill(-1);
  const q = new Uint32Array(N);
  depth[0] = 0; q[0] = 0;
  let head = 0, tail = 1, maxd = 0;
  while (head < tail) {
    const s = q[head++];
    const d = depth[s];
    const c = (s / 24) | 0, sp = s - c * 24;
    for (let j = 0; j < 10; j++) {
      const s2 = moveTable[c * 10 + j] * 24 + spM[sp * 10 + j];
      if (depth[s2] < 0) { depth[s2] = d + 1; if (d + 1 > maxd) maxd = d + 1; q[tail++] = s2; }
    }
  }
  return { depth, maxd, visited: tail };
}

function bfsCoordSliceParity(moveTable, spM) {
  // (coord, slicePerm, parity): 20160 x 24 x 2. Stronger phase-2 heuristic.
  const N = N_CORNER * 24 * 2;
  const depth = new Int8Array(N).fill(-1);
  const q = new Uint32Array(N);
  depth[0] = 0; q[0] = 0;
  let head = 0, tail = 1, maxd = 0;
  while (head < tail) {
    const s = q[head++];
    const d = depth[s];
    const c = (s / 48) | 0, rem = s - c * 48, sp = (rem / 2) | 0, p = rem % 2;
    for (let j = 0; j < 10; j++) {
      const s2 = (moveTable[c * 10 + j] * 24 + spM[sp * 10 + j]) * 2 + (p ^ P2_QUARTER[j]);
      if (depth[s2] < 0) { depth[s2] = d + 1; if (d + 1 > maxd) maxd = d + 1; q[tail++] = s2; }
    }
  }
  return { depth, maxd, visited: tail };
}

// rotate.js — whole-cube rotations for trying different orientations.
// A rotation moves facelets AND relabels colours so the rotated cube is a
// valid cubie state in the standard frame (centres back on their faces).
// If moves M solve the rotated cube R(C), then mapping each move back through
// the face map solves the original cube C.

const byPosNor = new Map();
for (const fl of FACELETS) byPosNor.set(key3(fl.pos) + '|' + key3(fl.nor), fl.index);

function rotVec(v, axis, dir) {
  const [x, y, z] = v;
  if (axis === 'x') return dir === 1 ? [x, -z, y] : [x, z, -y];
  if (axis === 'y') return dir === 1 ? [z, y, -x] : [-z, y, x];
  return dir === 1 ? [-y, x, z] : [y, -x, z];
}
// Face permutation: faceMap[F] = the face that face F rotates onto.
function faceMapFor(axis, dir) {
  const fm = new Array(6);
  for (let f = 0; f < 6; f++) {
    const nn = rotVec(FACE_AXES[f].n, axis, dir);
    fm[f] = FACE_AXES.findIndex((a) => a.n[0] === nn[0] && a.n[1] === nn[1] && a.n[2] === nn[2]);
  }
  return fm;
}
// Facelet permutation: perm[newIdx] = oldIdx.
function faceletPermFor(axis, dir) {
  const perm = new Array(54);
  for (const fl of FACELETS) {
    const np = rotVec(fl.pos, axis, dir);
    const nn = rotVec(fl.nor, axis, dir);
    const j = byPosNor.get(key3(np) + '|' + key3(nn));
    perm[j] = fl.index;
  }
  return perm;
}
function invertPerm(p) {
  const inv = new Array(p.length);
  for (let i = 0; i < p.length; i++) inv[p[i]] = i;
  return inv;
}
// Rotate a cubie state by 90 degrees about an axis. Returns the rotated cube
// as a valid cubie state in the standard frame (colours relabelled).
function rotateCubie(cube, axis, dir) {
  const perm = faceletPermFor(axis, dir);
  const s = cubieToFacelets(cube);
  const s2 = new Array(54);
  for (let i = 0; i < 54; i++) s2[i] = s[perm[i]];
  // relabel colours so centres are standard: centre of face F is s2[9F+4];
  // that colour must become FACES[F].
  const cmap = {};
  for (let f = 0; f < 6; f++) cmap[s2[9 * f + 4]] = FACES[f];
  const s3 = s2.map((ch) => cmap[ch]).join('');
  const out = faceletsToCubie(s3);
  if (!out) throw new Error('rotateCubie: relabelled string is not a cube: ' + s3);
  return out;
}
// Map a move on the rotated cube back to the equivalent move on the original
// cube: a turn of the face now at position F is a turn of the face that was
// at R^-1(F), same power. invFaceMap[F] = the original face now at F.
function moveMapFor(axis, dir) {
  const fm = faceMapFor(axis, dir);
  const inv = new Array(6);
  for (let f = 0; f < 6; f++) inv[fm[f]] = f;
  const map = new Array(18);
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0, power = m % 3;
    map[m] = inv[face] * 3 + power;
  }
  return map;
}
function makeRotation(axis, dir) {
  return { axis, dir, moveMap: moveMapFor(axis, dir) };
}
// Apply a rotation object to a cube.
function applyRotation(cube, rot) {
  return rotateCubie(cube, rot.axis, rot.dir);
}
// Map a solution for the rotated cube back to the original cube.
function unrotateMoves(moves, rot) {
  return moves.map((m) => rot.moveMap[m]);
}

// Compose two rotations: apply r1, then r2. The combined facelet perm and
// move map follow from the composition rules.
function composeRotations(r1, r2) {
  // facelet perm: combined[i] = r1.perm[r2.perm[i]]
  const perm = new Array(54);
  for (let i = 0; i < 54; i++) perm[i] = r1.perm[r2.perm[i]];
  // move map: a move on (r2∘r1)(C) maps back through r2 then r1
  const moveMap = new Array(18);
  for (let m = 0; m < 18; m++) moveMap[m] = r1.moveMap[r2.moveMap[m]];
  return { perm, moveMap };
}
// All 24 orientations of the cube, generated by BFS over the generators
// x+1 and y+1. The first is the identity. Each entry: { perm, moveMap }.
function allOrientations() {
  const ident = { perm: [...Array(54).keys()], moveMap: [...Array(18).keys()] };
  const gens = [makeRotationFull('x', 1), makeRotationFull('y', 1)];
  const seen = new Map();
  const out = [ident];
  seen.set(ident.perm.join(','), 0);
  const queue = [ident];
  while (queue.length > 0) {
    const cur = queue.shift();
    for (const g of gens) {
      const nxt = composeRotations(cur, g);
      const key = nxt.perm.join(',');
      if (!seen.has(key)) {
        seen.set(key, out.length);
        out.push(nxt);
        queue.push(nxt);
      }
    }
  }
  return out;
}
// Full rotation object with facelet perm + move map (for composition).
function makeRotationFull(axis, dir) {
  const perm = faceletPermFor(axis, dir);
  const moveMap = moveMapFor(axis, dir);
  return { perm, moveMap };
}
function applyRotationPerm(cube, rot) {
  const s = cubieToFacelets(cube);
  const s2 = new Array(54);
  for (let i = 0; i < 54; i++) s2[i] = s[rot.perm[i]];
  const cmap = {};
  for (let f = 0; f < 6; f++) cmap[s2[9 * f + 4]] = FACES[f];
  const s3 = s2.map((ch) => cmap[ch]).join('');
  const out = faceletsToCubie(s3);
  if (!out) throw new Error('applyRotationPerm: not a cube');
  return out;
}
function unrotateMovesPerm(moves, rot) {
  return moves.map((m) => rot.moveMap[m]);
}

// solver.js — solve one cube: multi-solution two-phase search, optionally
// across several whole-cube orientations. Deterministic: all budgets are
// fixed node counts; move order is fixed.

const FACE_OF = [0, 0, 0, 1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 4, 4, 5, 5, 5];
const SOLVED_STR = 'UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB';

function h2Of(T, co, ed, sp, par) {
  let h = T.cp[co * 2 + par];
  const a = T.ep[ed * 2 + par]; if (a > h) h = a;
  const b = T.cs[co * 24 + sp]; if (b > h) h = b;
  const c = T.es[ed * 24 + sp]; if (c > h) h = c;
  const d = T.csp[(co * 24 + sp) * 2 + par]; if (d > h) h = d;
  const e = T.esp[(ed * 24 + sp) * 2 + par]; if (e > h) h = e;
  return h;
}
function h1Of(T, tw, fl, sl) {
  let h = T.tf[tw * 2048 + fl];
  const a = T.sf[sl * 2048 + fl]; if (a > h) h = a;
  const b = T.slD[sl]; if (b > h) h = b;
  return h;
}

// Collect up to `want` phase-1 solutions of length exactly d1.
function collectP1(T, tw0, fl0, sl0, d1, want, counter, nodeLimit) {
  const sols = [];
  const path = new Array(d1);
  function dfs(tw, fl, sl, depth, lastFace) {
    counter.nodes++;
    if (counter.nodes > nodeLimit) return true;
    const h = h1Of(T, tw, fl, sl);
    if (depth + h > d1) return false;
    if (depth === d1) {
      if (tw === 0 && fl === 0 && sl === SLICE_SOLVED) { sols.push(path.slice()); return sols.length >= want; }
      return false;
    }
    for (let m = 0; m < 18; m++) {
      if (FACE_OF[m] === lastFace) continue;
      path[depth] = m;
      if (dfs(T.twM[tw * 18 + m], T.flM[fl * 18 + m], T.slM[sl * 18 + m], depth + 1, FACE_OF[m])) return true;
      if (counter.nodes > nodeLimit) return true;
    }
    return false;
  }
  dfs(tw0, fl0, sl0, 0, -1);
  return sols;
}

// Minimal phase-2 solution for a G1 state (IDA* from h2 up to maxDepth).
// Returns the move array or null.
function phase2Min(T, co0, ed0, sp0, par0, maxDepth, counter, nodeLimit) {
  for (let limit = h2Of(T, co0, ed0, sp0, par0); limit <= maxDepth; limit++) {
    const path = new Array(limit);
    let found = null;
    function dfs(co, ed, sp, par, depth, lastFace) {
      counter.nodes++;
      if (counter.nodes > nodeLimit) return true;
      if (found) return true;
      const h = h2Of(T, co, ed, sp, par);
      if (depth + h > limit) return false;
      if (depth === limit) {
        if (co === 0 && ed === 0 && sp === 0 && par === 0) { found = path.slice(); return true; }
        return false;
      }
      for (let j = 0; j < 10; j++) {
        const m = P2_MOVES[j];
        if (FACE_OF[m] === lastFace) continue;
        path[depth] = m;
        if (dfs(T.coM[co * 10 + j], T.edM[ed * 10 + j], T.spM[sp * 10 + j], par ^ P2_QUARTER[j], depth + 1, FACE_OF[m])) return true;
        if (counter.nodes > nodeLimit) return true;
      }
      return false;
    }
    dfs(co0, ed0, sp0, par0, 0, -1);
    if (found) return found;
    if (counter.nodes > nodeLimit) return null;
  }
  return null;
}

// Solve the cube in ONE orientation. Returns { moves, len, p1, p2, sols }.
function solveOrientation(T, cube, opts, counter) {
  const { solsPerDepth, extraDepths, targetTotal, nodeLimit, maxTotal } = opts;
  const tw0 = twistIdx(cube.co), fl0 = flipIdx(cube.eo), sl0 = sliceIdx(cube.ep);
  const h1 = h1Of(T, tw0, fl0, sl0);
  let d1min = h1, firstSols = [];
  while (d1min <= 12) {
    firstSols = collectP1(T, tw0, fl0, sl0, d1min, solsPerDepth, counter, nodeLimit);
    if (firstSols.length > 0) break;
    d1min++;
    if (counter.nodes > nodeLimit) return { moves: null, sols: 0 };
  }
  if (firstSols.length === 0) return { moves: null, sols: 0 };
  let best = null, bestP1 = 0, bestP2 = 0, nSols = 0;
  for (let di = 0; di <= extraDepths; di++) {
    const d1 = d1min + di;
    if (d1 > 14) break;
    const sols = di === 0 ? firstSols : collectP1(T, tw0, fl0, sl0, d1, solsPerDepth, counter, nodeLimit);
    nSols += sols.length;
    for (const p1 of sols) {
      const c = clone(cube);
      for (const m of p1) applyMove(c, m);
      const cap = best ? best.length - 1 - p1.length : (maxTotal - p1.length);
      if (cap < 0) continue;
      const p2 = phase2Min(T, cornerIdx(c.cp), edgeIdx(c.ep), slicePerm(c.ep), parityOf(c.cp), cap, counter, nodeLimit);
      if (p2) {
        const total = shorten(p1.concat(p2));
        if (!best || total.length < best.length) { best = total; bestP1 = p1.length; bestP2 = p2.length; }
        if (best.length <= targetTotal) return { moves: best, len: best.length, p1: bestP1, p2: bestP2, sols: nSols };
      }
      if (counter.nodes > nodeLimit) return { moves: best, len: best ? best.length : null, p1: bestP1, p2: bestP2, sols: nSols };
    }
    if (counter.nodes > nodeLimit) break;
  }
  return { moves: best, len: best ? best.length : null, p1: bestP1, p2: bestP2, sols: nSols };
}

// The orientation set: identity + 5 rotations covering all three U/D axes.
const ORIENTATIONS = [
  null,
  makeRotation('x', 1), makeRotation('x', -1),
  makeRotation('y', 1),
  makeRotation('z', 1), makeRotation('z', -1),
];

// Solve one cube across orientations. opts:
//   nodeLimit (default 60M), solsPerDepth (default 40), extraDepths (default 1),
//   targetTotal (default 19), maxTotal (default 24), orientations (default all).
// Returns { moves, len, nodes, detail: [{ orient, len, p1, p2, sols }] }.
function solveCubeFull(T, cube, opts = {}) {
  const nodeLimit = opts.nodeLimit || 60000000;
  const solsPerDepth = opts.solsPerDepth || 40;
  const extraDepths = opts.extraDepths !== undefined ? opts.extraDepths : 1;
  const targetTotal = opts.targetTotal || 19;
  const maxTotal = opts.maxTotal || 24;
  const orientations = opts.orientations || ORIENTATIONS;
  const counter = { nodes: 0 };
  let best = null;
  const detail = [];
  for (let oi = 0; oi < orientations.length; oi++) {
    const rot = orientations[oi];
    const isFull = rot && rot.perm !== undefined;
    const c = !rot ? cube : isFull ? applyRotationPerm(cube, rot) : applyRotation(cube, rot);
    const r = solveOrientation(T, c, { solsPerDepth, extraDepths, targetTotal, nodeLimit, maxTotal }, counter);
    let len = null, moves = null;
    if (r.moves) {
      moves = !rot ? r.moves : isFull ? shorten(unrotateMovesPerm(r.moves, rot)) : shorten(unrotateMoves(r.moves, rot));
      len = moves.length;
      // verify the mapped-back solution solves the original cube
      const v = clone(cube);
      for (const m of moves) applyMove(v, m);
      if (cubieToFacelets(v) !== SOLVED_STR) { moves = null; len = null; }
    }
    detail.push({ orient: oi, len, p1: r.p1, p2: r.p2, sols: r.sols });
    if (moves && (!best || len < best.length)) best = moves;
    if (best && best.length <= targetTotal) break;
    if (counter.nodes > nodeLimit) break;
  }
  return { moves: best, len: best ? best.length : null, nodes: counter.nodes, detail };
}

function shorten(moves) {
  let a = moves.slice();
  let changed = true;
  while (changed) {
    changed = false;
    const out = [];
    for (let i = 0; i < a.length; i++) {
      const m = a[i];
      const top = out[out.length - 1];
      if (top !== undefined && FACE_OF[top] === FACE_OF[m]) {
        const face = FACE_OF[m];
        const p1 = top % 3, p2 = m % 3;
        const sum = p1 + p2 + 2; // powers: 0=+1, 1=+2, 2=-1 => total = (p1+1)+(p2+1) mod 4
        const tot = sum % 4;
        out.pop();
        if (tot === 1) out.push(face * 3 + 0);
        else if (tot === 2) out.push(face * 3 + 1);
        else if (tot === 3) out.push(face * 3 + 2);
        // tot === 0: both cancel
        changed = true;
      } else {
        out.push(m);
      }
    }
    a = out;
  }
  return a;
}

const MOVE_NAMES = ['U', "U2", "U'", 'R', 'R2', "R'", 'F', 'F2', "F'", 'D', 'D2', "D'", 'L', 'L2', "L'", 'B', 'B2', "B'"];

function movesToString(moves) {
  return moves.map((m) => MOVE_NAMES[m]).join(' ');
}


// ---------- main driver ----------
const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR || '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR || '/output';
const IDS = ['i001', 'i002', 'i003', 'i004', 'i005', 'i006', 'i007', 'i008', 'i009', 'i010'];

function buildTables() {
  const twM = buildTwistMove(), flM = buildFlipMove(), slM = buildSliceMove();
  const coM = buildCornerMove(), edM = buildEdgeMove(), spM = buildSlicePermMove();
  const tf = bfsTwistFlip(twM, flM).depth;
  const slD = bfsSlice(slM).depth;
  const sf = bfsSliceFlip(slM, flM).depth;
  const cp = bfsParity(coM).depth;
  const ep = bfsParity(edM).depth;
  const cs = bfsCoordSlice(coM, spM).depth;
  const es = bfsCoordSlice(edM, spM).depth;
  const csp = bfsCoordSliceParity(coM, spM).depth;
  const esp = bfsCoordSliceParity(edM, spM).depth;
  return {
    twM, flM, slM, coM, edM, spM,
    tf, slD, sf, cp, ep, cs, es, csp, esp,
  };
}

const T = buildTables();
for (const id of IDS) {
  const inPath = join(INPUT_DIR, id, 'cube.txt');
  const outDir = join(OUTPUT_DIR, id);
  mkdirSync(outDir, { recursive: true });
  const outPath = join(outDir, 'solution.txt');
  let line = '\n';
  try {
    const facelets = readFileSync(inPath, 'utf8').trim();
    const cube = faceletsToCubie(facelets);
    if (cube) {
      const r = solveCubeFull(T, cube, {
        nodeLimit: 80000000,
        solsPerDepth: 120,
        extraDepths: 2,
        targetTotal: 19,
        maxTotal: 24,
      });
      if (r.moves && r.moves.length > 0) {
        // self-verify with the internal cube model before writing
        const v = clone(cube);
        for (const m of r.moves) applyMove(v, m);
        if (cubieToFacelets(v) === 'UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB') {
          line = movesToString(r.moves) + '\n';
        }
      }
    }
  } catch (e) {
    line = '\n';
  }
  writeFileSync(outPath, line, 'utf8');
}
