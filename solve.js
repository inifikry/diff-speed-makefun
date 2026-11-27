// A faster drop-in for makefun-diff 1.0.0.
//
// The rule, as the competition states it: split each text into lines after
// every "\n" (a last line without one is a line too), keep the common prefix
// then the common suffix, run Myers's greedy search between them (on each
// diagonal keep the path reaching furthest into the old text, a deletion
// winning a tie with an insertion, never stepping past either text's end,
// no diagonal pruned, every run of equal lines followed as far as it goes),
// and render the first path to reach both ends as hunks with 3 lines of
// context, hunks at most 6 kept lines apart sharing one hunk, deletions
// before insertions, and a "%" line after a line that ends its text without
// a newline.
//
// This file reaches the same answer faster by doing the same search with
// cheaper pieces: lines become small integers (one id per distinct line
// content plus its newline flag, shared by the two texts of one case, so
// line equality is one integer compare), the search's furthest-x rows live
// in a single flat Int32Array (level d starts at d*d, diagonal k at
// d*d + k + d, -1 meaning no path yet), so no object is built per cell,
// and the script is walked back out of those stored rows, replaying the
// same tie-break at every step, which rebuilds exactly the forward
// search's first path.

/** The patch's first word. */
const FORMAT = 'makefun-diff/1';

/** Kept lines a hunk shows before and after each change run. */
const CONTEXT = 3;

/** Run kinds, as small integers. */
const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/**
 * One text cut into lines, each line carrying an integer id. Two lines
 * share an id exactly when they are the same code units, their trailing
 * "\n" (or its absence) included: the id folds the line's content together
 * with whether the line ends in "\n". The content-to-base table is shared
 * by the two texts of a single case and never reused across cases.
 */
function splitLines(text, intern) {
  const parts = text.split('\n');
  const last = parts.length - 1;
  const count = last + (parts[last] !== '' ? 1 : 0);
  const ids = new Int32Array(count);
  for (let i = 0; i < count; i++) {
    const s = parts[i];
    let base = intern.get(s);
    if (base === undefined) {
      base = intern.size;
      intern.set(s, base);
    }
    ids[i] = base * 2 + (i < last ? 1 : 0);
  }
  return { parts, last, count, ids };
}

/**
 * Myers's greedy forward pass over the middle slices a and b (token ids,
 * prefix and suffix already stripped). Returns the edit distance d, the
 * diagonal k of the first path to reach both ends, and the flat table of
 * every level's furthest-x row, which the backtrack reads.
 */
function greedySearch(a, b) {
  const n = a.length;
  const m = b.length;
  let cap = 1024;
  let table = new Int32Array((cap + 1) * (cap + 1));
  let x = 0;
  let y = 0;
  while (x < n && y < m && a[x] === b[y]) {
    x++;
    y++;
  }
  table[0] = x;
  if (x === n && y === m) return { d: 0, k: 0, table };
  for (let d = 1; d <= n + m; d++) {
    if (d > cap) {
      const nextCap = cap * 2;
      const next = new Int32Array((nextCap + 1) * (nextCap + 1));
      next.set(table.subarray(0, (cap + 1) * (cap + 1)));
      table = next;
      cap = nextCap;
    }
    const base = d * d;
    const prev = (d - 1) * (d - 1);
    const top = 2 * d;
    const prevRow = table.subarray(prev, prev + 2 * d - 1);
    const curRow = table.subarray(base, base + 2 * d + 1);
    // The two edge diagonals have only one candidate each: k = -d takes an
    // insertion from diagonal k + 1 of the level below, k = d a deletion
    // from diagonal k - 1. Handling them apart keeps the middle loop free
    // of edge checks.
    {
      const fromIns = prevRow[0];
      let xx = fromIns >= 0 && fromIns + d - 1 < m ? fromIns : -2;
      if (xx >= 0) {
        let yy = xx + d;
        while (xx < n && yy < m && a[xx] === b[yy]) {
          xx++;
          yy++;
        }
        if (xx === n && yy === m) {
          curRow[0] = xx;
          return { d, k: -d, table };
        }
      }
      curRow[0] = xx;
    }
    for (let j = 2; j <= top - 2; j += 2) {
      const k = j - d;
      const fromDel = prevRow[j - 2];
      const byDel = fromDel >= 0 && fromDel < n ? fromDel + 1 : -2;
      const fromIns = prevRow[j];
      const byIns = fromIns >= 0 && fromIns - k - 1 < m ? fromIns : -2;
      let xx = byDel >= byIns ? byDel : byIns;
      if (xx >= 0) {
        let yy = xx - k;
        while (xx < n && yy < m && a[xx] === b[yy]) {
          xx++;
          yy++;
        }
        if (xx === n && yy === m) {
          curRow[j] = xx;
          return { d, k, table };
        }
      }
      curRow[j] = xx;
    }
    {
      const fromDel = prevRow[top - 2];
      let xx = fromDel >= 0 && fromDel < n ? fromDel + 1 : -2;
      if (xx >= 0) {
        let yy = xx - d;
        while (xx < n && yy < m && a[xx] === b[yy]) {
          xx++;
          yy++;
        }
        if (xx === n && yy === m) {
          curRow[top] = xx;
          return { d, k: d, table };
        }
      }
      curRow[top] = xx;
    }
  }
  throw new Error('diff: the search ended without reaching both ends');
}

/**
 * Walk the stored rows back from the end, replaying the forward pass's
 * choice at every level, and rebuild the middle slices' edit script as
 * runs of kept, deleted and inserted lines, in order.
 */
function rebuildRuns(a, b, found) {
  const n = a.length;
  const m = b.length;
  const table = found.table;
  const rev = [];
  let d = found.d;
  let k = found.k;
  let x = table[d * d + (k + d)];
  while (d > 0) {
    const prev = (d - 1) * (d - 1);
    const j = k + d;
    const top = 2 * d;
    let byDel = -2;
    let byIns = -2;
    let fromDel = -1;
    let fromIns = -1;
    if (j >= 2) {
      fromDel = table[prev + j - 2];
      if (fromDel >= 0 && fromDel < n) byDel = fromDel + 1;
    }
    if (j <= top - 2) {
      fromIns = table[prev + j];
      if (fromIns >= 0 && fromIns - (k + 1) < m) byIns = fromIns;
    }
    let kind;
    let landed;
    let prevK;
    if (byDel >= byIns) {
      kind = DELETE;
      landed = byDel;
      prevK = k - 1;
    } else {
      kind = INSERT;
      landed = byIns;
      prevK = k + 1;
    }
    const kept = x - landed;
    if (kept > 0) rev.push({ kind: KEEP, count: kept });
    rev.push({ kind, count: 1 });
    x = table[prev + (prevK + (d - 1))];
    k = prevK;
    d--;
  }
  if (x > 0) rev.push({ kind: KEEP, count: x });
  const runs = [];
  for (let i = rev.length - 1; i >= 0; i--) {
    const r = rev[i];
    const last = runs[runs.length - 1];
    if (last !== undefined && last.kind === r.kind) last.count += r.count;
    else runs.push({ kind: r.kind, count: r.count });
  }
  return runs;
}

/** One covered line as the patch writes it, with its "%" line when it had no newline. */
function emitLine(op, parts, last, i) {
  return op + parts[i] + (i < last ? '\n' : '\n%\n');
}

/**
 * Render the patch: the header line, then each hunk with its "@" line and
 * its covered lines, deletions before insertions inside every change run.
 */
function renderPatch(a, b, runs) {
  const n = a.count;
  const m = b.count;
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }
  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(emitLine('=', a.parts, a.last, at));
      for (let i = 0; i < c.dels; i++) out.push(emitLine('-', a.parts, a.last, c.o + i));
      for (let i = 0; i < c.ins; i++) out.push(emitLine('+', b.parts, b.last, c.p + i));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(emitLine('=', a.parts, a.last, at));
  }
  return out.join('');
}

/** makefun-diff 1.0.0's answer for one case's input: its patch of { old, new }. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('diff: the input is { old, new }, two strings');
  }
  const intern = new Map();
  const a = splitLines(input.old, intern);
  const b = splitLines(input.new, intern);
  const na = a.count;
  const nb = b.count;
  let prefix = 0;
  while (prefix < na && prefix < nb && a.ids[prefix] === b.ids[prefix]) prefix++;
  let suffix = 0;
  while (suffix < na - prefix && suffix < nb - prefix && a.ids[na - 1 - suffix] === b.ids[nb - 1 - suffix]) suffix++;
  const found = greedySearch(a.ids.subarray(prefix, na - suffix), b.ids.subarray(prefix, nb - suffix));
  const middle = rebuildRuns(a.ids.subarray(prefix, na - suffix), b.ids.subarray(prefix, nb - suffix), found);
  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  for (const r of middle) runs.push(r);
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });
  return renderPatch(a, b, runs);
}
