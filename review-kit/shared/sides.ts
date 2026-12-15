import type { DiffChunk, FileBlock } from "./blocks";
import { type DiffFile, type DiffHunk, type DiffLine, isChange } from "./diff";
import { hideWhitespaceChanges } from "./display";

/** A line as one side of a block shows it, numbered in the diff's real old and new files. */
export interface SideLine {
  readonly text: string;
  /** Null for a line the diff adds. */
  readonly oldNumber: number | null;
  /** Null for a line the diff removes. */
  readonly newNumber: number | null;
}

export interface Side {
  readonly text: string;
  readonly lines: readonly SideLine[];
}

/** A run of changed lines, as `[start, end)` line indexes into each side. */
export interface ChangeRun {
  readonly original: readonly [number, number];
  readonly modified: readonly [number, number];
}

export interface BlockSides {
  readonly original: Side;
  readonly modified: Side;
  readonly changes: readonly ChangeRun[];
  /** Ends before the change past the limit, leaving out the rest of the file. */
  readonly cut: boolean;
}

export interface ShownHunk {
  readonly header: string;
  readonly lines: readonly DiffLine[];
  /** Where `lines` sit in the list they were cut from. */
  readonly start: number;
  readonly end: number;
}

interface Line extends SideLine {
  readonly eol: boolean;
}

export const CONTEXT_LINES = 3;
const NO_NEWLINE_MARKER = "\\ No newline at end of file";
export const CAPPED_CHANGES = 400;
export const MORE_CHANGES_STEP = 2000;
export const SECTION_CHANGE_BUDGET = 2000;
export const SECTION_CAPPED_CHANGES = 500;

/**
 * The file before and after the block's own changes, given `newText`, the file as the whole diff
 * leaves it. `ignoreWhitespace` shows whitespace-only edits as unchanged, as `git diff -w` would.
 */
export function blockSides(
  block: FileBlock,
  newText: string,
  ignoreWhitespace: boolean,
  changeLimit = Infinity,
): BlockSides {
  const { lines, cut } = wholeFileLines(block, newText, ignoreWhitespace, changeLimit);
  const sideOf = (dropped: DiffLine["kind"]) =>
    side(lines.flatMap((line) => (line.kind === dropped ? [] : [{ ...line, eol: line.noNewlineMarker == null }])));
  return { original: sideOf("add"), modified: sideOf("del"), changes: changeRuns(lines), cut };
}

function changeRuns(lines: readonly DiffLine[]): ChangeRun[] {
  const runs: ChangeRun[] = [];
  let original = 0;
  let modified = 0;
  for (let i = 0; i < lines.length; ) {
    if (!isChange(lines[i])) {
      original++;
      modified++;
      i++;
      continue;
    }
    const start = [original, modified] as const;
    for (; i < lines.length && isChange(lines[i]); i++) {
      if (lines[i].kind === "del") original++;
      else modified++;
    }
    runs.push({ original: [start[0], original], modified: [start[1], modified] });
  }
  return runs;
}

/** The whole file as the block shows it: its own changes among every other line, unchanged. */
export function wholeFileLines(
  block: FileBlock,
  newText: string,
  ignoreWhitespace: boolean,
  changeLimit = Infinity,
): { lines: DiffLine[]; cut: boolean } {
  const unchanged = splitLines(newText);
  const { hunks, cut } = takeBlockChanges(block, ignoreWhitespace, changeLimit);
  const lines: DiffLine[] = [];
  let next = 0;
  let oldShift = 0;
  const keepUnchanged = (end: number) => {
    for (; next < end && next < unchanged.length; next++) {
      const { text, eol } = unchanged[next];
      const noNewlineMarker = eol ? null : NO_NEWLINE_MARKER;
      lines.push({ kind: "context", text, oldNumber: next + 1 + oldShift, newNumber: next + 1, noNewlineMarker });
    }
  };
  for (const { hunk, lines: taken } of hunks) {
    const oldCount = hunk.lines.filter((line) => line.kind !== "add").length;
    const newCount = hunk.lines.filter((line) => line.kind !== "del").length;
    // An empty new side's start names the line before the hunk.
    keepUnchanged(newCount === 0 ? hunk.newStart : hunk.newStart - 1);
    for (const line of taken) lines.push(line);
    next += newCount;
    oldShift += oldCount - newCount;
  }
  if (!cut) keepUnchanged(unchanged.length);
  return { lines, cut };
}

/**
 * Lines within `context` of a change, or of a range in `shown`, cut into hunks. `cut` says `lines`
 * end where `takeChanges` cut them: the hunks are the uncut lines' hunks, up to there.
 */
export function hunksOf(
  lines: readonly DiffLine[],
  context: number,
  shown: readonly (readonly [number, number])[] = [],
  cut = false,
): ShownHunk[] {
  const ranges: [number, number][] = [];
  const add = (start: number, end: number) => ranges.push([Math.max(0, start), Math.min(lines.length, end)]);
  lines.forEach((line, i) => {
    if (isChange(line)) add(i - context, i + context + 1);
  });
  for (const [start, end] of shown) add(start, end);
  if (cut) add(lines.length - context, lines.length);
  ranges.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const [start, end] of ranges) {
    const last = merged[merged.length - 1];
    if (last != null && start <= last[1]) last[1] = Math.max(last[1], end);
    else if (start < end) merged.push([start, end]);
  }
  const hunks = merged.map(([start, end]) => {
    const hunkLines = lines.slice(start, end);
    return { header: rangeHeader(hunkLines), lines: hunkLines, start, end };
  });
  const last = hunks[hunks.length - 1];
  return cut && last != null && !last.lines.some(isChange) ? hunks.slice(0, -1) : hunks;
}

export function shownChangeCount(block: FileBlock, ignoreWhitespace: boolean): number {
  return block.file.hunks.reduce((count, hunk) => count + shownLines(block, hunk, ignoreWhitespace).filter(isChange).length, 0);
}

/**
 * A change limit for each of a section's files, given how many changes each shows: over
 * `SECTION_CHANGE_BUDGET` in all, the largest files above `SECTION_CAPPED_CHANGES` are cut to it
 * until the section fits or none are left.
 */
export function sectionChangeLimits(changes: readonly number[]): number[] {
  const limits = changes.map(() => Infinity);
  let total = changes.reduce((sum, count) => sum + count, 0);
  const largestFirst = changes
    .map((count, index) => ({ count, index }))
    .filter(({ count }) => count > SECTION_CAPPED_CHANGES)
    .sort((a, b) => b.count - a.count);
  for (const { count, index } of largestFirst) {
    if (total <= SECTION_CHANGE_BUDGET) break;
    limits[index] = SECTION_CAPPED_CHANGES;
    total -= count - SECTION_CAPPED_CHANGES;
  }
  return limits;
}

/** The smallest change limit that keeps every line `wanted` picks in view. */
export function changesThrough(
  block: FileBlock,
  ignoreWhitespace: boolean,
  wanted: (line: DiffLine) => boolean,
): number {
  let changes = 0;
  let through = 0;
  for (const hunk of block.file.hunks) {
    const lines = shownLines(block, hunk, ignoreWhitespace);
    for (let i = 0; i < lines.length; i++) {
      if (wanted(lines[i])) {
        // Through the end of its run: a cut inside a run keeps removals and additions in proportion.
        let end = i;
        while (end < lines.length && isChange(lines[end])) end++;
        through = changes + end - i;
      }
      if (isChange(lines[i])) changes++;
    }
  }
  return through;
}

/** The smallest change limit that shows `line` of the file's `side`, changed or not. */
export function changesToShow(block: FileBlock, ignoreWhitespace: boolean, side: "old" | "new", line: number): number {
  return changesThrough(block, ignoreWhitespace, (shown) => {
    const number = side === "new" ? shown.newNumber : shown.oldNumber;
    return number != null && number <= line;
  });
}

/** The block's own changes with a few lines of context, cut into hunks the way git would. */
export function blockHunks(
  block: FileBlock,
  ignoreWhitespace: boolean,
  changeLimit = Infinity,
): { hunks: ShownHunk[]; cut: boolean } {
  const { hunks, cut } = takeBlockChanges(block, ignoreWhitespace, changeLimit);
  const last = hunks.length - 1;
  return { hunks: hunks.flatMap(({ lines }, i) => hunksOf(lines, CONTEXT_LINES, [], cut && i === last)), cut };
}

/** Each hunk's shown lines, through `changeLimit` changes across the block. */
function takeBlockChanges(
  block: FileBlock,
  ignoreWhitespace: boolean,
  changeLimit: number,
): { hunks: { hunk: DiffHunk; lines: readonly DiffLine[] }[]; cut: boolean } {
  const hunks: { hunk: DiffHunk; lines: readonly DiffLine[] }[] = [];
  let changes = 0;
  for (const hunk of block.file.hunks) {
    const taken = takeChanges(shownLines(block, hunk, ignoreWhitespace), changeLimit - changes);
    hunks.push({ hunk, lines: taken.lines });
    if (taken.cut) return { hunks, cut: true };
    changes += taken.changes;
  }
  return { hunks, cut: false };
}

/**
 * The lines up to `room` changes in. A run of changes the limit falls inside keeps its removals and
 * additions in proportion, so a rewritten block shows old and new lines rather than only the old.
 */
export function takeChanges(
  lines: readonly DiffLine[],
  room: number,
): { lines: readonly DiffLine[]; changes: number; cut: boolean } {
  const taken: DiffLine[] = [];
  let changes = 0;
  for (let i = 0; i < lines.length; ) {
    if (!isChange(lines[i])) {
      taken.push(lines[i++]);
      continue;
    }
    let end = i;
    while (end < lines.length && isChange(lines[end])) end++;
    const run = lines.slice(i, end);
    i = end;
    if (changes + run.length <= room) {
      for (const line of run) taken.push(line);
      changes += run.length;
      continue;
    }
    const left = room - changes;
    const removals = run.filter((line) => line.kind === "del").length;
    const keptRemovals = Math.min(removals, Math.ceil((left * removals) / run.length));
    let removed = 0;
    let added = 0;
    for (const line of run) {
      if (line.kind === "del" ? removed++ < keptRemovals : added++ < left - keptRemovals) taken.push(line);
    }
    return { lines: taken, changes: room, cut: true };
  }
  return { lines: taken, changes, cut: false };
}

export function rangeHeader(lines: readonly Omit<SideLine, "text">[]): string {
  const olds = lines.flatMap((line) => (line.oldNumber == null ? [] : [line.oldNumber]));
  const news = lines.flatMap((line) => (line.newNumber == null ? [] : [line.newNumber]));
  return `@@ -${olds[0] ?? 0},${olds.length} +${news[0] ?? 0},${news.length} @@`;
}

/** The new file from the old one, for when the new side's objects are gone. */
export function applyHunks(oldText: string, file: DiffFile): string {
  const unchanged = splitLines(oldText);
  const out: Line[] = [];
  let next = 0;
  for (const hunk of file.hunks) {
    const oldCount = hunk.lines.filter((line) => line.kind !== "add").length;
    const first = oldCount === 0 ? hunk.oldStart : hunk.oldStart - 1;
    while (next < first) out.push(unchanged[next++]);
    for (const line of hunk.lines) {
      if (line.kind !== "del") out.push({ ...line, eol: line.noNewlineMarker == null });
    }
    next = first + oldCount;
  }
  while (next < unchanged.length) out.push(unchanged[next++]);
  return side(out).text;
}

function shownLines(block: FileBlock, hunk: DiffHunk, ignoreWhitespace: boolean): DiffLine[] {
  const own = indexesIn(block.chunks, hunk);
  const later = indexesIn(block.later, hunk);
  const lines = hunk.lines.flatMap((line, i): DiffLine[] => {
    if (line.kind === "context" || own.has(i)) return [line];
    // An earlier addition and a later removal are on both sides; the other two are on neither.
    return (line.kind === "add") !== later.has(i) ? [{ ...line, kind: "context" }] : [];
  });
  return ignoreWhitespace ? hideWhitespaceChanges(lines) : lines;
}

function indexesIn(chunks: readonly DiffChunk[], hunk: DiffHunk): Set<number> {
  const indexes = new Set<number>();
  for (const chunk of chunks) {
    if (chunk.hunk !== hunk) continue;
    for (let i = chunk.start; i < chunk.end; i++) indexes.add(i);
  }
  return indexes;
}

function side(lines: readonly Line[]): Side {
  const last = lines[lines.length - 1];
  const text = lines.map((line) => line.text).join("\n") + (last?.eol === true ? "\n" : "");
  return { text, lines: lines.map(({ text, oldNumber, newNumber }) => ({ text, oldNumber, newNumber })) };
}

function splitLines(text: string): Line[] {
  if (text === "") return [];
  const parts = text.split("\n");
  const eol = text.endsWith("\n");
  if (eol) parts.pop();
  return parts.map((part, i) => ({ text: part, eol: eol || i < parts.length - 1, oldNumber: null, newNumber: null }));
}
