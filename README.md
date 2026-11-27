# Diff two texts faster

[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/inifikry/diff-speed-makefun/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/inifikry/diff-speed-makefun/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

A faster drop-in for makefun-diff 1.0.0: for every case's input `{ old, new }`,
it returns exactly the patch makefun-diff returns, as one JSON string, but
with much less CPU time.

## Layout

- `solve.js` — the entry. `run(input)` returns make.fun's patch of
  `{ old, new }`: the common prefix, then the common suffix, then Myers's
  greedy search between them (deletion-first tie-break, no diagonal pruned),
  rendered as hunks with 3 lines of context, hunks at most 6 kept lines
  apart sharing one hunk, deletions before insertions, and a `%` line after
  a line that ends its text without a newline.
- `main.ts` — the program the harness runs. It reads every case from
  `/input/cases.json`, answers each one alone with `run`, and writes
  `/output/answers.json`.

## How it is faster

The search is the same greedy search, but with cheaper pieces: lines become
small integers (one id per distinct line content plus its newline flag,
shared by the two texts of one case, so line equality is one integer
compare), the search's furthest-x rows live in a single flat `Int32Array`
(level `d` starts at `d*d`, diagonal `k` at `d*d + k + d`, a negative entry
meaning no path yet), so no object is built per cell, and the script is
walked back out of those stored rows, replaying the same tie-break at every
step, which rebuilds exactly the forward search's first path.

## Run

```sh
node main.ts
```

It reads `/input/cases.json` (`MAKEFUN_INPUT_DIR` outside a container) and
writes `/output/answers.json` (`MAKEFUN_OUTPUT_DIR`). Node 22 or later.
No dependencies, nothing to install.

## License

MIT. See `LICENSE`.
