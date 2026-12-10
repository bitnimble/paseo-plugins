import type { FileBlock } from "../kit/shared/blocks";
import type { DiffFile, ParsedDiff } from "../kit/shared/diff";

/** A file's changes against the review's base, by its new lines, 1-based. */
export interface LineChanges {
  readonly added: ReadonlySet<number>;
  /** Removed lines, by the new line they sat before; one past the last line for those at the end. */
  readonly removed: ReadonlyMap<number, RemovedLines>;
}

export interface RemovedLines {
  /** The old line of the first. */
  readonly oldStart: number;
  readonly lines: readonly string[];
}

/** A changed line of the review's diff. */
export interface ReviewLine {
  readonly path: string;
  readonly side: "old" | "new";
  readonly line: number;
}

/** By new path, relative to the root. */
export function diffLineChanges(diff: ParsedDiff): ReadonlyMap<string, LineChanges> {
  const changes = new Map<string, LineChanges>();
  for (const file of diff.files) {
    if (file.newPath != null && !file.binary) changes.set(file.newPath, fileLineChanges(file));
  }
  return changes;
}

/** `changes` in a model whose lines are `treeLines` of the file, or the file's own lines when null. */
export function changesInModel(
  changes: LineChanges,
  treeLines: readonly (number | null)[] | null,
): { added: { modelLine: number; line: number }[]; removed: (RemovedLines & { afterLine: number })[] } {
  const modelLines =
    treeLines == null ? null : new Map(treeLines.flatMap((line, i) => (line == null ? [] : [[line, i + 1] as const])));
  const toModel = (line: number): number | undefined => (modelLines == null ? line : modelLines.get(line));
  return {
    added: [...changes.added].flatMap((line) => {
      const modelLine = toModel(line);
      return modelLine == null ? [] : [{ modelLine, line }];
    }),
    removed: [...changes.removed].flatMap(([before, removed]) => {
      const next = toModel(before);
      const afterLine = next != null ? next - 1 : before === 1 ? 0 : toModel(before - 1);
      return afterLine == null ? [] : [{ ...removed, afterLine }];
    }),
  };
}

/** Whether `block` shows `target` as a changed line. */
export function blockHolds(block: FileBlock, target: ReviewLine): boolean {
  if (block.file.path !== target.path) return false;
  return block.chunks.some(({ hunk, start, end }) =>
    hunk.lines
      .slice(start, end)
      .some((line) =>
        target.side === "new" ? line.kind === "add" && line.newNumber === target.line : line.kind === "del" && line.oldNumber === target.line,
      ),
  );
}

/** Where to show `target`: the block changing it, else any showing its file; in section `preferred` where either is. */
export function blockFor(
  sections: readonly (readonly FileBlock[])[],
  target: ReviewLine,
  preferred: number,
): { section: number; block: number } | null {
  const find = (matches: (block: FileBlock) => boolean): { section: number; block: number } | null => {
    for (const section of [preferred, ...sections.keys()]) {
      const block = sections[section]?.findIndex(matches) ?? -1;
      if (block >= 0) return { section, block };
    }
    return null;
  };
  return find((block) => blockHolds(block, target)) ?? find((block) => block.file.path === target.path);
}

function fileLineChanges(file: DiffFile): LineChanges {
  const added = new Set<number>();
  const removed = new Map<number, RemovedLines>();
  for (const hunk of file.hunks) {
    let pending: string[] = [];
    let oldStart = 0;
    // A hunk without new lines starts after line `newStart`.
    let next = hunk.newStart + 1;
    for (const line of hunk.lines) {
      if (line.kind === "del") {
        if (pending.length === 0) oldStart = line.oldNumber ?? 0;
        pending.push(line.text);
        continue;
      }
      if (line.newNumber == null) continue;
      if (pending.length > 0) removed.set(line.newNumber, { oldStart, lines: pending });
      pending = [];
      if (line.kind === "add") added.add(line.newNumber);
      next = line.newNumber + 1;
    }
    if (pending.length > 0) removed.set(next, { oldStart, lines: pending });
  }
  return { added, removed };
}
