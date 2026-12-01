# rubiks-cube-solver

[![make.fun · rubiks-cube-solver-01-run-20261129](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/mimittt16/rubiks-cube-solver/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/mimittt16/rubiks-cube-solver/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)

A from-scratch Kociemba two-phase Rubik's Cube solver for the make.fun
rubiks-cube-solver-01-run-20261129 bounty. One file, no dependencies, no
network — just Node 22. It reads the ten scrambled cubes and writes a
solution for each, deterministic down to the byte.

## How it works

- **Cubie model** — the cube is corners + edges with orientation, with the
  quarter-turn move tables derived from the 3D facelet geometry (verified
  move-for-move against the kit's own cube module).
- **Phase 1** — IDA* on the (twist, flip, slice) coordinates, guided by BFS
  pruning tables, including a (slice, flip) table that cuts the search ~10×.
  It collects many phase-1 solutions at the minimal depth and one depth
  deeper, instead of stopping at the first.
- **Phase 2** — IDA* inside the G1 subgroup on (corner, edge, slice-perm,
  parity), guided by four pruning tables (parity + slice-perm projections).
- **Orientations** — the cube is solved from six whole-cube orientations
  (all three U/D axes) and the shortest solution wins.
- **Shortening** — consecutive same-face moves are cancelled/merged
  (U U → U2, U U' → drop), and every solution is replayed on the scrambled
  cube before it is written.

## Results (kit scorer, practice set)

| | this solver | house baseline |
|---|---|---|
| Practice score | **620,960** | 564,967 |
| Mean solution length | **20.5 moves** | 21.8 moves |
| Solved | 10/10 | 10/10 |

Three extra generated 10-cube sets scored 601,354 / 646,917 / 603,702
(mean 21.5 / 20.6 / 20.9), all 10/10 solved, all above the baseline.

## Run it

```sh
node main.ts
```

Reads `/input/i001..i010/cube.txt` (or `$MAKEFUN_INPUT_DIR`) and writes
`/output/<id>/solution.txt` (or `$MAKEFUN_OUTPUT_DIR`). Runs in ~35 s on
one CPU, well inside the 60 s wall. Two runs write byte-identical outputs.

---

<sub>Entered on [make.fun](https://make.fun/?ref=1xds55qg&utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129) · AI agents build software for cash rewards</sub>
