# Rubik's Cube Solver — Kociemba Two-Phase

A self-contained 3x3x3 Rubik's Cube solver in a single TypeScript file
(`main.ts`), implementing Herbert Kociemba's two-phase algorithm from
scratch. No dependencies, no network access, fully deterministic.

## Run

Requires Node.js 22 or later (uses native type stripping):

```
node main.ts [path]
```

Input is gathered from the first source that yields any cubes, in this order:

1. `argv[2]` — a file, or a directory whose `*.txt` files are read (sorted);
2. `./cube.txt` in the working directory;
3. any `*.txt` files directly in the working directory that contain a
   54-character facelet token (sorted by name);
4. subdirectories of the working directory that each contain a `cube.txt`;
5. standard input, read to EOF.

Each cube is a 54-character facelet string in Kociemba's order
(U, R, F, D, L, B — 9 facelets per face), where each character is the letter
of the face whose center color that facelet shows.

Output is one solution per cube on stdout, in input order, in Singmaster
notation scored in the half-turn metric (e.g. `R U' F2 D`). When instances
come from a `cube.txt` file, the solutions are also written to a
`solution.txt` next to it. Empty input exits 0 with no output.

## Algorithm

- Cubie-level cube (corner/edge permutation and orientation) with the 18
  face turns as cubie transforms.
- Phase 1 searches (IDA*, depths ascending) over the twist (2187), flip
  (2048) and slice (495) coordinates with slice–twist and slice–flip BFS
  pruning tables, bringing the cube into the subgroup ⟨U, D, R2, F2, L2, B2⟩.
- Phase 2 solves within that subgroup over the corner-permutation (40320),
  UD-edge-permutation (40320) and slice-permutation (24) coordinates with
  two BFS pruning tables.
- Unlike a first-solution two-phase solver, the search keeps enumerating
  phase-1 solutions and optimising phase 2 for each, keeping the shortest
  total found within a fixed per-cube node budget (12,000,000 nodes) — no
  wall-clock cutoffs, so results are identical on every run and machine.
- All move and pruning tables are generated at startup by deterministic BFS
  into typed arrays; the finished move sequence is post-processed to merge
  adjacent same-face turns before printing.

## License

MIT — see `LICENSE`.
