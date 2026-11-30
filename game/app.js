// CubeLab Solver 2 — UI logic: draws the cube as an unfolded net on a
// canvas and drives the solver from solver.js.
(function () {
  'use strict';
  var S = window.CubeSolver;

  var COLORS = ['#f4f4f4', '#c41e3a', '#009b48', '#ffd500', '#ff5800', '#0051ba'];
  var NET_ORIGIN = { 0: [3, 0], 4: [0, 3], 2: [3, 3], 1: [6, 3], 5: [9, 3], 3: [3, 6] };
  var CELL = 68; // canvas is 12 x 9 cells
  var PAD = 5;

  var canvas = document.getElementById('cube');
  var ctx = canvas.getContext('2d');
  var statusEl = document.getElementById('status');
  var countsEl = document.getElementById('counts');
  var scrambleEl = document.getElementById('scramble-text');
  var solutionEl = document.getElementById('solution-list');
  var btnScramble = document.getElementById('btn-scramble');
  var btnSolve = document.getElementById('btn-solve');
  var btnPrev = document.getElementById('btn-prev');
  var btnNext = document.getElementById('btn-next');
  var btnPlay = document.getElementById('btn-play');
  var btnReset = document.getElementById('btn-reset');

  var stickers = S.solvedStickers();
  var scrambledSnapshot = null; // sticker state right after scrambling
  var scrambleMoves = [];
  var solutionMoves = null;
  var step = 0; // how many solution moves are currently applied
  var playing = false;
  var playTimer = null;
  var flashFace = -1;
  var flashTimer = null;
  var tablesReady = false;

  function cloneStickers(list) {
    return list.map(function (s) {
      return { p: s.p.slice(), n: s.n.slice(), c: s.c };
    });
  }

  function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }

  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function draw() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (var i = 0; i < stickers.length; i++) {
      var s = stickers[i];
      var f = S.faceOfNormal(s.n);
      var origin = NET_ORIGIN[f];
      var rel = [s.p[0] - s.n[0], s.p[1] - s.n[1], s.p[2] - s.n[2]];
      var a = dot(rel, S.FACE_RIGHT[f]);
      var b = dot(rel, S.FACE_DOWN[f]);
      var x = (origin[0] + a + 1) * CELL + PAD;
      var y = (origin[1] + b + 1) * CELL + PAD;
      var size = CELL - PAD * 2;
      ctx.fillStyle = COLORS[s.c];
      roundRect(x, y, size, size, 9);
      ctx.fill();
      if (flashFace === f) {
        ctx.fillStyle = 'rgba(255,255,255,0.35)';
        roundRect(x, y, size, size, 9);
        ctx.fill();
      }
      if (a === 0 && b === 0) {
        ctx.fillStyle = 'rgba(0,0,0,0.55)';
        ctx.font = 'bold 26px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(S.FACE_LETTER[f], x + size / 2, y + size / 2 + 1);
      }
    }
  }

  function setStatus(text) { statusEl.textContent = text; }

  function refreshCounts() {
    var sc = scrambleMoves.length ? String(scrambleMoves.length) : '—';
    var so = solutionMoves ? String(solutionMoves.length) : '—';
    var st = solutionMoves ? step + ' / ' + solutionMoves.length : '—';
    countsEl.textContent = 'Scramble: ' + sc + ' · Solution: ' + so + ' · Step: ' + st;
    btnPrev.disabled = !solutionMoves || step <= 0;
    btnNext.disabled = !solutionMoves || step >= solutionMoves.length;
    btnPlay.disabled = !solutionMoves;
    btnSolve.disabled = !!solutionMoves;
  }

  function renderSolutionList() {
    solutionEl.innerHTML = '';
    if (!solutionMoves) {
      solutionEl.innerHTML = '<span class="hint">No solution yet.</span>';
      return;
    }
    solutionMoves.forEach(function (m, i) {
      var chip = document.createElement('span');
      chip.className = 'chip' + (i < step ? ' done' : i === step ? ' now' : '');
      chip.textContent = S.MOVE_NAME[m];
      chip.title = 'Jump to step ' + (i + 1);
      chip.addEventListener('click', function () { jumpTo(i + 1); });
      solutionEl.appendChild(chip);
    });
  }

  function flash(face) {
    flashFace = face;
    draw();
    if (flashTimer) clearTimeout(flashTimer);
    flashTimer = setTimeout(function () { flashFace = -1; draw(); }, 190);
  }

  // Apply one high-level move (face * 3 + power) to the sticker state.
  function applyUiMove(m) {
    var face = (m / 3) | 0;
    var power = m % 3;
    var turns = power === 0 ? 1 : power === 1 ? 2 : 3;
    for (var i = 0; i < turns; i++) S.turnFace(stickers, face);
    flash(face);
  }

  function inverseMove(m) {
    var face = (m / 3) | 0;
    var power = m % 3;
    return face * 3 + (power === 0 ? 2 : power === 1 ? 1 : 0);
  }

  function stopPlay() {
    playing = false;
    if (playTimer) clearInterval(playTimer);
    playTimer = null;
    btnPlay.textContent = '▶ Play';
  }

  function jumpTo(target) {
    if (!solutionMoves || !scrambledSnapshot) return;
    stopPlay();
    stickers = cloneStickers(scrambledSnapshot);
    for (var i = 0; i < target; i++) {
      var m = solutionMoves[i];
      var face = (m / 3) | 0;
      var power = m % 3;
      var turns = power === 0 ? 1 : power === 1 ? 2 : 3;
      for (var t = 0; t < turns; t++) S.turnFace(stickers, face);
    }
    step = target;
    flashFace = -1;
    draw();
    renderSolutionList();
    refreshCounts();
    if (step === solutionMoves.length) setStatus('Solved! 🎉 ' + solutionMoves.length + ' moves.');
    else setStatus('Step ' + step + ' of ' + solutionMoves.length + '.');
  }

  btnScramble.addEventListener('click', function () {
    stopPlay();
    stickers = S.solvedStickers();
    scrambleMoves = [];
    var prevFace = -1;
    for (var i = 0; i < 25; i++) {
      var face = (Math.random() * 6) | 0;
      while (face === prevFace) face = (Math.random() * 6) | 0;
      prevFace = face;
      scrambleMoves.push(face * 3 + ((Math.random() * 3) | 0));
    }
    for (var j = 0; j < scrambleMoves.length; j++) {
      var m = scrambleMoves[j];
      var f2 = (m / 3) | 0;
      var power = m % 3;
      var turns = power === 0 ? 1 : power === 1 ? 2 : 3;
      for (var t = 0; t < turns; t++) S.turnFace(stickers, f2);
    }
    scrambledSnapshot = cloneStickers(stickers);
    solutionMoves = null;
    step = 0;
    scrambleEl.textContent = S.movesToString(scrambleMoves);
    setStatus('Scrambled with 25 moves. Now hit “Solve”.');
    draw();
    renderSolutionList();
    refreshCounts();
  });

  btnSolve.addEventListener('click', function () {
    if (solutionMoves) return;
    stopPlay();
    setStatus(tablesReady ? 'Solving…' : 'Building pruning tables (first solve only)…');
    // Let the status paint before the synchronous search starts.
    setTimeout(function () {
      var t0 = Date.now();
      S.buildTables();
      tablesReady = true;
      var cubie = S.extractCubie(stickers);
      if (S.isSolved(cubie)) {
        setStatus('The cube is already solved — scramble it first.');
        return;
      }
      solutionMoves = S.solveCube(cubie);
      step = 0;
      var secs = ((Date.now() - t0) / 1000).toFixed(1);
      setStatus('Solution found: ' + solutionMoves.length + ' moves (search took ' + secs + 's). Step through it or press Play.');
      renderSolutionList();
      refreshCounts();
      draw();
    }, 30);
  });

  btnNext.addEventListener('click', function () {
    if (!solutionMoves || step >= solutionMoves.length) return;
    applyUiMove(solutionMoves[step]);
    step++;
    draw();
    renderSolutionList();
    refreshCounts();
    if (step === solutionMoves.length) setStatus('Solved! 🎉 ' + solutionMoves.length + ' moves.');
    else setStatus('Step ' + step + ' of ' + solutionMoves.length + ': ' + S.MOVE_NAME[solutionMoves[step - 1]]);
  });

  btnPrev.addEventListener('click', function () {
    if (!solutionMoves || step <= 0) return;
    step--;
    applyUiMove(inverseMove(solutionMoves[step]));
    draw();
    renderSolutionList();
    refreshCounts();
    setStatus('Step ' + step + ' of ' + solutionMoves.length + '.');
  });

  btnPlay.addEventListener('click', function () {
    if (!solutionMoves) return;
    if (playing) { stopPlay(); return; }
    if (step >= solutionMoves.length) jumpTo(0);
    playing = true;
    btnPlay.textContent = '⏸ Pause';
    playTimer = setInterval(function () {
      if (step >= solutionMoves.length) { stopPlay(); return; }
      btnNext.click();
      if (step >= solutionMoves.length) stopPlay();
    }, 480);
  });

  btnReset.addEventListener('click', function () {
    stopPlay();
    stickers = S.solvedStickers();
    scrambledSnapshot = null;
    scrambleMoves = [];
    solutionMoves = null;
    step = 0;
    scrambleEl.textContent = '—';
    setStatus('Ready. Hit “Scramble”, then “Solve”.');
    draw();
    renderSolutionList();
    refreshCounts();
  });

  draw();
  renderSolutionList();
  refreshCounts();
})();
