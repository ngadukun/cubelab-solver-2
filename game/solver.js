// CubeLab Solver 2 — browser port of the solver in ../main.ts.
// Same design, plain JavaScript: the cube is a set of stickers with 3D
// positions and normals; face turns are layer rotations; a cubie state
// is extracted from the stickers; a two-phase IDA* search (Kociemba
// style) with runtime-generated pruning tables produces the solution.
// Exposes window.CubeSolver. No dependencies.
(function () {
  'use strict';

  var U = 0, R = 1, F = 2, D = 3, L = 4, B = 5;
  var FACE_LETTER = ['U', 'R', 'F', 'D', 'L', 'B'];
  var FACE_NORMAL = [
    [0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1],
  ];
  var FACE_RIGHT = [
    [1, 0, 0], [0, 0, -1], [1, 0, 0], [1, 0, 0], [0, 0, 1], [-1, 0, 0],
  ];
  var FACE_DOWN = [
    [0, 0, 1], [0, -1, 0], [0, -1, 0], [0, 0, -1], [0, -1, 0], [0, -1, 0],
  ];

  function faceOfNormal(n) {
    for (var f = 0; f < 6; f++) {
      var m = FACE_NORMAL[f];
      if (m[0] === n[0] && m[1] === n[1] && m[2] === n[2]) return f;
    }
    throw new Error('not a face normal');
  }

  function solvedStickers() {
    var out = [];
    for (var f = 0; f < 6; f++) {
      var n = FACE_NORMAL[f], r = FACE_RIGHT[f], d = FACE_DOWN[f];
      for (var a = -1; a <= 1; a++) {
        for (var b = -1; b <= 1; b++) {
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

  // Rotate v by -90 degrees about unit axis k: v' = -(k x v) + k (k . v).
  function rotMinus90(v, k) {
    var cx = k[1] * v[2] - k[2] * v[1];
    var cy = k[2] * v[0] - k[0] * v[2];
    var cz = k[0] * v[1] - k[1] * v[0];
    var dot = k[0] * v[0] + k[1] * v[1] + k[2] * v[2];
    return [k[0] * dot - cx, k[1] * dot - cy, k[2] * dot - cz];
  }

  function turnFace(stickers, f) {
    var k = FACE_NORMAL[f];
    for (var i = 0; i < stickers.length; i++) {
      var s = stickers[i];
      if (s.p[0] * k[0] + s.p[1] * k[1] + s.p[2] * k[2] === 1) {
        s.p = rotMinus90(s.p, k);
        s.n = rotMinus90(s.n, k);
      }
    }
  }

  var CORNER_POS = [
    [1, 1, 1], [-1, 1, 1], [-1, 1, -1], [1, 1, -1],
    [1, -1, 1], [-1, -1, 1], [-1, -1, -1], [1, -1, -1],
  ];
  var CORNER_DIRS = [
    [[0, 1, 0], [1, 0, 0], [0, 0, 1]],
    [[0, 1, 0], [0, 0, 1], [-1, 0, 0]],
    [[0, 1, 0], [-1, 0, 0], [0, 0, -1]],
    [[0, 1, 0], [0, 0, -1], [1, 0, 0]],
    [[0, -1, 0], [0, 0, 1], [1, 0, 0]],
    [[0, -1, 0], [-1, 0, 0], [0, 0, 1]],
    [[0, -1, 0], [0, 0, -1], [-1, 0, 0]],
    [[0, -1, 0], [1, 0, 0], [0, 0, -1]],
  ];
  var EDGE_POS = [
    [1, 1, 0], [0, 1, 1], [-1, 1, 0], [0, 1, -1],
    [1, -1, 0], [0, -1, 1], [-1, -1, 0], [0, -1, -1],
    [1, 0, 1], [-1, 0, 1], [-1, 0, -1], [1, 0, -1],
  ];
  var EDGE_DIRS = [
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

  function sameVec(a, b) { return a[0] === b[0] && a[1] === b[1] && a[2] === b[2]; }
  function colourKey(cols) {
    return cols.slice().sort(function (x, y) { return x - y; }).join(',');
  }

  var HOME_CORNER = {};
  var HOME_EDGE = {};
  var CORNER_PRIMARY = [];
  var EDGE_PRIMARY = [];
  (function () {
    var i, cols;
    for (i = 0; i < 8; i++) {
      cols = CORNER_DIRS[i].map(faceOfNormal);
      HOME_CORNER[colourKey(cols)] = i;
      CORNER_PRIMARY.push(cols.indexOf(U) >= 0 ? U : D);
    }
    for (i = 0; i < 12; i++) {
      cols = EDGE_DIRS[i].map(faceOfNormal);
      HOME_EDGE[colourKey(cols)] = i;
      EDGE_PRIMARY.push(
        cols.indexOf(U) >= 0 ? U : cols.indexOf(D) >= 0 ? D : cols.indexOf(F) >= 0 ? F : B,
      );
    }
  })();

  function extractCubie(stickers) {
    var cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
    var i, j, here, home, prim, sticker;
    for (i = 0; i < 8; i++) {
      here = stickers.filter(function (s) { return sameVec(s.p, CORNER_POS[i]); });
      home = HOME_CORNER[colourKey(here.map(function (s) { return s.c; }))];
      cp[i] = home;
      prim = CORNER_PRIMARY[home];
      sticker = null;
      for (j = 0; j < here.length; j++) if (here[j].c === prim) sticker = here[j];
      co[i] = -1;
      for (j = 0; j < 3; j++) if (sameVec(CORNER_DIRS[i][j], sticker.n)) co[i] = j;
    }
    for (i = 0; i < 12; i++) {
      here = stickers.filter(function (s) { return sameVec(s.p, EDGE_POS[i]); });
      home = HOME_EDGE[colourKey(here.map(function (s) { return s.c; }))];
      ep[i] = home;
      prim = EDGE_PRIMARY[home];
      sticker = null;
      for (j = 0; j < here.length; j++) if (here[j].c === prim) sticker = here[j];
      eo[i] = sameVec(sticker.n, EDGE_DIRS[i][0]) ? 0 : 1;
    }
    return { cp: cp, co: co, ep: ep, eo: eo };
  }

  var IDENTITY_CUBIE = {
    cp: [0, 1, 2, 3, 4, 5, 6, 7],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };

  function isSolved(s) {
    for (var i = 0; i < 8; i++) if (s.cp[i] !== i || s.co[i] !== 0) return false;
    for (var j = 0; j < 12; j++) if (s.ep[j] !== j || s.eo[j] !== 0) return false;
    return true;
  }

  function applyMove(s, m) {
    var cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
    for (var j = 0; j < 8; j++) {
      var k = m.cp[j];
      cp[j] = s.cp[k];
      co[j] = (s.co[k] + m.co[j]) % 3;
    }
    for (var j2 = 0; j2 < 12; j2++) {
      var k2 = m.ep[j2];
      ep[j2] = s.ep[k2];
      eo[j2] = (s.eo[k2] + m.eo[j2]) % 2;
    }
    return { cp: cp, co: co, ep: ep, eo: eo };
  }

  function applySeq(s, moves) {
    var cur = s;
    for (var i = 0; i < moves.length; i++) cur = applyMove(cur, MOVES[moves[i]]);
    return cur;
  }

  var QUARTER = [];
  for (var qf = 0; qf < 6; qf++) {
    var qst = solvedStickers();
    turnFace(qst, qf);
    QUARTER.push(extractCubie(qst));
  }
  var MOVES = [];
  for (var mf = 0; mf < 6; mf++) {
    var cur = IDENTITY_CUBIE;
    for (var p = 0; p < 3; p++) {
      cur = applyMove(cur, QUARTER[mf]);
      MOVES.push(cur);
    }
  }
  var MOVE_NAME = [];
  for (var nf = 0; nf < 6; nf++) {
    for (var np = 0; np < 3; np++) MOVE_NAME.push(FACE_LETTER[nf] + ['', '2', "'"][np]);
  }
  function movesToString(moves) {
    return moves.map(function (m) { return MOVE_NAME[m]; }).join(' ');
  }

  /* Coordinates ---------------------------------------------------- */
  function twistOf(co) {
    var t = 0;
    for (var i = 0; i < 7; i++) t = t * 3 + co[i];
    return t;
  }
  function flipOf(eo) {
    var f = 0;
    for (var i = 0; i < 11; i++) f = f * 2 + eo[i];
    return f;
  }
  function binom(n, k) {
    if (k < 0 || n < k) return 0;
    var r = 1;
    for (var i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
    return r;
  }
  function sliceOf(ep) {
    var rank = 0, cnt = 0;
    for (var i = 0; i < 12; i++) {
      if (ep[i] >= 8) { cnt++; rank += binom(i, cnt); }
    }
    return rank;
  }
  var SLICE_HOME = sliceOf(IDENTITY_CUBIE.ep);

  function coFromTwist(t) {
    var co = new Array(8).fill(0), sum = 0;
    for (var i = 6; i >= 0; i--) { co[i] = t % 3; sum += co[i]; t = (t / 3) | 0; }
    co[7] = (3 - (sum % 3)) % 3;
    return co;
  }
  function eoFromFlip(f) {
    var eo = new Array(12).fill(0), sum = 0;
    for (var i = 10; i >= 0; i--) { eo[i] = f & 1; sum += eo[i]; f >>= 1; }
    eo[11] = sum % 2;
    return eo;
  }
  function epFromSlice(rank) {
    var pos = [0, 0, 0, 0], rem = rank;
    for (var k = 4; k >= 1; k--) {
      var x = k - 1;
      while (binom(x + 1, k) <= rem) x++;
      pos[k - 1] = x;
      rem -= binom(x, k);
    }
    var ep = new Array(12).fill(-1);
    for (var j = 0; j < 4; j++) ep[pos[j]] = 8 + j;
    var next = 0;
    for (var i = 0; i < 12; i++) if (ep[i] < 0) ep[i] = next++;
    return ep;
  }
  function permRank(a) {
    var n = a.length, r = 0;
    for (var i = 0; i < n - 1; i++) {
      var c = 0;
      for (var j = i + 1; j < n; j++) if (a[j] < a[i]) c++;
      r = r * (n - i) + c;
    }
    return r;
  }
  function permUnrank(rank, n) {
    var digits = new Array(n).fill(0);
    for (var i = n - 2; i >= 0; i--) { digits[i] = rank % (n - i); rank = (rank / (n - i)) | 0; }
    var avail = [];
    for (var a = 0; a < n; a++) avail.push(a);
    var out = [];
    for (var b = 0; b < n; b++) out.push(avail.splice(digits[b], 1)[0]);
    return out;
  }
  function cpermOf(s) { return permRank(s.cp); }
  function epermOf(s) { return permRank(s.ep.slice(0, 8)); }
  function slicePermOf(s) { return permRank([s.ep[8] - 8, s.ep[9] - 8, s.ep[10] - 8, s.ep[11] - 8]); }

  var P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16];
  var P2_FACE = P2_MOVES.map(function (m) { return (m / 3) | 0; });

  var twistMove, flipMove, sliceMove, cpermMove, epermMove, slicePermMove;
  var distTwistSlice, distFlipSlice, distCpermSlice, distEpermSlice;
  var tablesBuilt = false;

  function bfsPair(sizeA, sizeB, tableA, tableB, stride, cols, startA, startB) {
    var dist = new Int8Array(sizeA * sizeB).fill(-1);
    var queue = new Int32Array(sizeA * sizeB);
    var head = 0, tail = 0;
    var start = startA * sizeB + startB;
    dist[start] = 0;
    queue[tail++] = start;
    while (head < tail) {
      var cur = queue[head++];
      var a = (cur / sizeB) | 0;
      var b = cur - a * sizeB;
      var d = dist[cur] + 1;
      var aRow = a * stride, bRow = b * stride;
      for (var ci = 0; ci < cols.length; ci++) {
        var col = cols[ci];
        var next = tableA[aRow + col] * sizeB + tableB[bRow + col];
        if (dist[next] < 0) { dist[next] = d; queue[tail++] = next; }
      }
    }
    return dist;
  }

  function buildTables() {
    if (tablesBuilt) return;
    tablesBuilt = true;
    var idCp = IDENTITY_CUBIE.cp, idEp = IDENTITY_CUBIE.ep;
    var zeroCo = IDENTITY_CUBIE.co, zeroEo = IDENTITY_CUBIE.eo;
    var t, f, s, c, e, sp, m, k, base;

    twistMove = new Uint16Array(2187 * 18);
    for (t = 0; t < 2187; t++) {
      base = { cp: idCp, co: coFromTwist(t), ep: idEp, eo: zeroEo };
      for (m = 0; m < 18; m++) twistMove[t * 18 + m] = twistOf(applyMove(base, MOVES[m]).co);
    }
    flipMove = new Uint16Array(2048 * 18);
    for (f = 0; f < 2048; f++) {
      base = { cp: idCp, co: zeroCo, ep: idEp, eo: eoFromFlip(f) };
      for (m = 0; m < 18; m++) flipMove[f * 18 + m] = flipOf(applyMove(base, MOVES[m]).eo);
    }
    sliceMove = new Uint16Array(495 * 18);
    for (s = 0; s < 495; s++) {
      base = { cp: idCp, co: zeroCo, ep: epFromSlice(s), eo: zeroEo };
      for (m = 0; m < 18; m++) sliceMove[s * 18 + m] = sliceOf(applyMove(base, MOVES[m]).ep);
    }
    cpermMove = new Uint32Array(40320 * 10);
    for (c = 0; c < 40320; c++) {
      base = { cp: permUnrank(c, 8), co: zeroCo, ep: idEp, eo: zeroEo };
      for (k = 0; k < 10; k++) cpermMove[c * 10 + k] = cpermOf(applyMove(base, MOVES[P2_MOVES[k]]));
    }
    epermMove = new Uint32Array(40320 * 10);
    for (e = 0; e < 40320; e++) {
      base = { cp: idCp, co: zeroCo, ep: permUnrank(e, 8).concat([8, 9, 10, 11]), eo: zeroEo };
      for (k = 0; k < 10; k++) epermMove[e * 10 + k] = epermOf(applyMove(base, MOVES[P2_MOVES[k]]));
    }
    slicePermMove = new Uint16Array(24 * 10);
    for (sp = 0; sp < 24; sp++) {
      base = {
        cp: idCp, co: zeroCo,
        ep: [0, 1, 2, 3, 4, 5, 6, 7].concat(permUnrank(sp, 4).map(function (x) { return x + 8; })),
        eo: zeroEo,
      };
      for (k = 0; k < 10; k++) slicePermMove[sp * 10 + k] = slicePermOf(applyMove(base, MOVES[P2_MOVES[k]]));
    }

    var ALL_COLS = [];
    for (var i = 0; i < 18; i++) ALL_COLS.push(i);
    var P2_COLS = [];
    for (var j = 0; j < 10; j++) P2_COLS.push(j);
    distTwistSlice = bfsPair(2187, 495, twistMove, sliceMove, 18, ALL_COLS, 0, SLICE_HOME);
    distFlipSlice = bfsPair(2048, 495, flipMove, sliceMove, 18, ALL_COLS, 0, SLICE_HOME);
    distCpermSlice = bfsPair(40320, 24, cpermMove, slicePermMove, 10, P2_COLS, 0, 0);
    distEpermSlice = bfsPair(40320, 24, epermMove, slicePermMove, 10, P2_COLS, 0, 0);
  }

  /* Search ---------------------------------------------------------- */
  var nodes1 = 0, nodes2 = 0;
  var NODE1_BUDGET = 30000000, NODE2_BUDGET = 60000000;

  function dfs1(t, f, s, depth, prevFace, path, visit) {
    if (t === 0 && f === 0 && s === SLICE_HOME) {
      return depth === 0 ? visit(path) : false;
    }
    if (depth === 0) return false;
    var h = Math.max(distTwistSlice[t * 495 + s], distFlipSlice[f * 495 + s]);
    if (h > depth) return false;
    if (++nodes1 > NODE1_BUDGET) return true;
    for (var m = 0; m < 18; m++) {
      var face = (m / 3) | 0;
      if (face === prevFace) continue;
      if (prevFace >= 0 && face === (prevFace + 3) % 6 && face < prevFace) continue;
      path.push(m);
      var stop = dfs1(
        twistMove[t * 18 + m], flipMove[f * 18 + m], sliceMove[s * 18 + m],
        depth - 1, face, path, visit,
      );
      path.pop();
      if (stop) return true;
    }
    return false;
  }

  function dfs2(c, e, sp, depth, prevFace, path) {
    if (c === 0 && e === 0 && sp === 0) return depth === 0;
    if (depth === 0) return false;
    var hA = distCpermSlice[c * 24 + sp];
    var hB = distEpermSlice[e * 24 + sp];
    if ((hA > hB ? hA : hB) > depth) return false;
    if (++nodes2 > NODE2_BUDGET) return false;
    var cRow = c * 10, eRow = e * 10, sRow = sp * 10;
    for (var k = 0; k < 10; k++) {
      var face = P2_FACE[k];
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

  function ida2(c, e, sp, cap) {
    var lb = Math.max(distCpermSlice[c * 24 + sp], distEpermSlice[e * 24 + sp]);
    for (var d = lb; d <= cap; d++) {
      var path = [];
      if (dfs2(c, e, sp, d, -1, path)) return path;
    }
    return null;
  }

  var STOP_AT = 22;
  var ENDPOINTS_PER_DEPTH = 12;
  var MAX_EXTRA_DEPTH = 1;
  var MAX_ATTEMPTS = 14;

  function solveCube(start) {
    buildTables();
    nodes1 = 0;
    nodes2 = 0;
    var t0 = twistOf(start.co);
    var f0 = flipOf(start.eo);
    var s0 = sliceOf(start.ep);
    var h1 = Math.max(distTwistSlice[t0 * 495 + s0], distFlipSlice[f0 * 495 + s0]);
    var best = null;
    var attempts = 0;
    var finished = new Set();

    function describe(path1) {
      var st = applySeq(start, path1);
      var c = cpermOf(st), e = epermOf(st), sp = slicePermOf(st);
      var lb2 = Math.max(distCpermSlice[c * 24 + sp], distEpermSlice[e * 24 + sp]);
      return { path1: path1, c: c, e: e, sp: sp, lb2: lb2 };
    }
    function finish(info) {
      var key = (info.c * 40320 + info.e) * 24 + info.sp;
      if (finished.has(key)) return;
      finished.add(key);
      if (best !== null && info.path1.length + info.lb2 >= best.length) return;
      attempts++;
      var cap = best === null ? 24 : best.length - info.path1.length - 1;
      var p2 = ida2(info.c, info.e, info.sp, cap);
      if (p2 !== null) {
        var total = info.path1.concat(p2);
        if (best === null || total.length < best.length) best = total;
      }
    }
    function gather(d1, limit) {
      var infos = [];
      var seen = 0;
      dfs1(t0, f0, s0, d1, -1, [], function (path) {
        seen++;
        infos.push(describe(path.slice()));
        return seen >= limit;
      });
      infos.sort(function (a, b) { return (a.path1.length + a.lb2) - (b.path1.length + b.lb2); });
      return infos;
    }

    for (var d1 = h1; d1 <= 12 && best === null; d1++) {
      var first = gather(d1, 24);
      for (var i = 0; i < first.length; i++) {
        finish(first[i]);
        if (best !== null) break;
      }
    }
    if (best === null) throw new Error('solver found no solution');

    for (var d2 = h1; d2 <= Math.min(12, h1 + MAX_EXTRA_DEPTH); d2++) {
      if (best.length <= STOP_AT || attempts > MAX_ATTEMPTS || d2 >= best.length) break;
      var more = gather(d2, ENDPOINTS_PER_DEPTH);
      for (var j = 0; j < more.length; j++) {
        if (best.length <= STOP_AT || attempts > MAX_ATTEMPTS) break;
        finish(more[j]);
      }
    }
    return best;
  }

  window.CubeSolver = {
    FACE_NORMAL: FACE_NORMAL,
    FACE_RIGHT: FACE_RIGHT,
    FACE_DOWN: FACE_DOWN,
    FACE_LETTER: FACE_LETTER,
    MOVE_NAME: MOVE_NAME,
    faceOfNormal: faceOfNormal,
    solvedStickers: solvedStickers,
    turnFace: turnFace,
    extractCubie: extractCubie,
    applySeq: applySeq,
    isSolved: isSolved,
    buildTables: buildTables,
    solveCube: solveCube,
    movesToString: movesToString,
    IDENTITY_CUBIE: IDENTITY_CUBIE,
  };
})();
