# CubeLab Solver 2

[![make.fun · rubiks-cube-solver-01-run-20261129](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/ngadukun/cubelab-solver-2/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/ngadukun/cubelab-solver-2/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)

A 3x3 Rubik's Cube simulator and solver in TypeScript, written entirely
from scratch — no dependencies, no copied tables, no external solver
code. It solves 300 seeded 25-move scrambles with an average solution
length of **22.57 moves** (min 18, max 25), verifies every solution by
re-applying it, and writes the full record to `results.json`.

## How it works

- **Geometric cube model.** Every sticker is a point with a 3D position
  and an outward normal; a face turn is a literal rotation of one layer
  of stickers (Rodrigues' formula in exact integer arithmetic). The
  cubie representation — corner/edge permutation plus orientation — is
  extracted from that model, and all move tables are derived from it.
- **Two-phase solver (Kociemba style).** Phase 1 orients all pieces and
  brings the four UD-slice edges home, searching the (twist, flip,
  slice) coordinate space. Phase 2 finishes inside the subgroup
  ⟨U, D, R2, L2, F2, B2⟩ using (corner permutation, edge permutation,
  slice permutation) coordinates.
- **Runtime-generated pruning tables.** Both phases are IDA* searches
  guided by exact BFS distances over two-coordinate projections —
  (twist, slice) and (flip, slice) for phase 1, (corner, slice) and
  (edge, slice) for phase 2. The tables are rebuilt from the geometry
  on every run (~1 s); nothing is shipped as data.
- **Deterministic.** A seeded PRNG produces the scrambles, the search
  order is fixed, and every stopping rule is a move/node counter, never
  a clock — two runs produce byte-identical output.

## Run it

```sh
node main.ts
```

Writes `results.json` (scrambles, solutions, per-solve move counts and
statistics) and a copy of `screenshots/` into `$MAKEFUN_OUTPUT_DIR`
(falling back to `./out`). Total runtime is about 5–6 seconds.

## Interactive UI

Open `game/index.html` in a browser: scramble the cube, solve it with
the same solver (ported to plain JavaScript in `game/solver.js`), then
step through the solution move by move, jump to any step by clicking a
move chip, or play the whole solution back automatically.

## Layout

- `main.ts` — the simulator, solver and benchmark driver (single file)
- `game/` — the interactive UI (`index.html`, `style.css`, `solver.js`, `app.js`)
- `screenshots/` — captures of the UI, also handed in by `main.ts`

## License

MIT — see `LICENSE`.
