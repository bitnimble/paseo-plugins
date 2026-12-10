import type { DiffFile, ParsedDiff } from "../kit/shared/diff";

/** A file's changes against the review's base, by its new lines, 1-based. */
export interface LineChanges {
  readonly added: ReadonlySet<number>;
  /** Removed lines, by the new line they sat before; one past the last line for those at the end. */
  readonly removed: ReadonlyMap<number, readonly string[]>;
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
): { added: number[]; removed: { afterLine: number; lines: readonly string[] }[] } {
  const modelLines =
    treeLines == null ? null : new Map(treeLines.flatMap((line, i) => (line == null ? [] : [[line, i + 1] as const])));
  const toModel = (line: number): number | undefined => (modelLines == null ? line : modelLines.get(line));
  return {
    added: [...changes.added].flatMap((line) => toModel(line) ?? []),
    removed: [...changes.removed].flatMap(([before, lines]) => {
      const next = toModel(before);
      const afterLine = next != null ? next - 1 : before === 1 ? 0 : toModel(before - 1);
      return afterLine == null ? [] : [{ afterLine, lines }];
    }),
  };
}

function fileLineChanges(file: DiffFile): LineChanges {
  const added = new Set<number>();
  const removed = new Map<number, string[]>();
  for (const hunk of file.hunks) {
    let pending: string[] = [];
    // A hunk without new lines starts after line `newStart`.
    let next = hunk.newStart + 1;
    for (const line of hunk.lines) {
      if (line.kind === "del") {
        pending.push(line.text);
        continue;
      }
      if (line.newNumber == null) continue;
      if (pending.length > 0) removed.set(line.newNumber, pending);
      pending = [];
      if (line.kind === "add") added.add(line.newNumber);
      next = line.newNumber + 1;
    }
    if (pending.length > 0) removed.set(next, pending);
  }
  return { added, removed };
}
