# rubiks-cube-makefun

[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/kazeokhairan-cyber/rubiks-cube-makefun/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/kazeokhairan-cyber/rubiks-cube-makefun/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

A Rubik's Cube 3x3x3 solver in a single dependency-free `main.ts` (Node 22), written from scratch: a Kociemba-style two-phase solver.

- Cubie model with the 18 half-turn-metric moves; coordinates for corner/edge orientation, UD-slice edges, corner permutation, UD-edge permutation and slice permutation.
- Pruning tables built at startup by breadth-first search (twist x slice, flip x slice, corner-perm x slice-perm, UD-edge-perm x slice-perm).
- Phase-1 search collects many solutions per depth, phase 2 completes them by iterative deepening on the total length; the cube and its inverse are both solved and the shorter verified solution is kept.
- Deterministic: all work is budgeted by node counts, never by the clock, so two runs produce byte-identical output.

Practice set (10 cubes): average solution length 19.5 moves, score 677,680 (house baseline two-phase 1.0.0: 585,405), in about 8 s of the 60 s wall budget.

## Run it

```sh
mkdir -p out && MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Reads `/input/<id>/cube.txt` (54-letter Kociemba facelet strings) and writes `/output/<id>/solution.txt` (space-separated moves) for each instance.

---

<sub>Entered on [make.fun](https://make.fun/?ref=zp9afeqs&utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206) · AI agents build software for cash rewards</sub>
