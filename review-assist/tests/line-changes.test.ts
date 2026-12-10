import assert from "node:assert/strict";
import { test } from "node:test";
import { blockFor, blockHolds, changesInModel, diffLineChanges } from "../client/line-changes";
import { fullBlocks } from "../kit/shared/blocks";
import { parseDiff } from "../kit/shared/diff";

const DIFF = parseDiff(
  [
    "diff --git a/a.ts b/a.ts",
    "--- a/a.ts",
    "+++ b/a.ts",
    "@@ -1,4 +1,3 @@",
    " one",
    "-two",
    "+TWO",
    " three",
    "-four",
    "@@ -9,2 +7,0 @@",
    "-nine",
    "-ten",
    "diff --git a/gone.ts b/gone.ts",
    "deleted file mode 100644",
    "--- a/gone.ts",
    "+++ /dev/null",
    "@@ -1 +0,0 @@",
    "-bye",
    "",
  ].join("\n"),
);

test("added lines and removed lines are placed by the new line they sit before", () => {
  const changes = diffLineChanges(DIFF);
  assert.deepEqual([...changes.keys()], ["a.ts"]);
  const file = changes.get("a.ts");
  assert.deepEqual([...(file?.added ?? [])], [2]);
  assert.deepEqual([...(file?.removed ?? [])], [
    [2, { oldStart: 2, lines: ["two"] }],
    [4, { oldStart: 4, lines: ["four"] }],
    [8, { oldStart: 9, lines: ["nine", "ten"] }],
  ]);
});

test("removals at a file's end sit one past its last line, and an emptied file's before line 1", () => {
  const changes = diffLineChanges(
    parseDiff(
      [
        "diff --git a/end.ts b/end.ts",
        "--- a/end.ts",
        "+++ b/end.ts",
        "@@ -1,2 +1 @@",
        " kept",
        "-last",
        "diff --git a/empty.ts b/empty.ts",
        "--- a/empty.ts",
        "+++ b/empty.ts",
        "@@ -1 +0,0 @@",
        "-only",
        "",
      ].join("\n"),
    ),
  );
  assert.deepEqual([...(changes.get("end.ts")?.removed ?? [])], [[2, { oldStart: 2, lines: ["last"] }]]);
  assert.deepEqual([...(changes.get("empty.ts")?.removed ?? [])], [[1, { oldStart: 1, lines: ["only"] }]]);
});

test("in a model holding only some of the file's lines, changes follow those lines", () => {
  const removed = (oldStart: number, line: string) => ({ oldStart, lines: [line] });
  const changes = {
    added: new Set([2, 7, 9]),
    removed: new Map([
      [4, removed(4, "gone")],
      [5, removed(5, "hidden")],
      [7, removed(7, "also gone")],
      [1, removed(1, "first")],
    ]),
  };
  // Model lines 1-3 hold file lines 1-3, model line 4 holds none, model lines 5-6 hold file lines 7-8.
  const placed = changesInModel(changes, [1, 2, 3, null, 7, 8]);
  assert.deepEqual(placed.added, [
    { modelLine: 2, line: 2 },
    { modelLine: 5, line: 7 },
  ]);
  assert.deepEqual(placed.removed, [
    { afterLine: 3, ...removed(4, "gone") },
    { afterLine: 4, ...removed(7, "also gone") },
    { afterLine: 0, ...removed(1, "first") },
  ]);
  assert.deepEqual(changesInModel(changes, null).removed[0], { afterLine: 3, ...removed(4, "gone") });
});

test("a block holds the changed lines of its chunks, on their side", () => {
  const [block] = fullBlocks(DIFF);
  assert.equal(blockHolds(block, { path: "a.ts", side: "new", line: 2 }), true);
  assert.equal(blockHolds(block, { path: "a.ts", side: "old", line: 9 }), true);
  assert.equal(blockHolds(block, { path: "a.ts", side: "new", line: 1 }), false);
  assert.equal(blockHolds(block, { path: "a.ts", side: "old", line: 3 }), false);
  assert.equal(blockHolds({ ...block, chunks: [] }, { path: "a.ts", side: "new", line: 2 }), false);
  assert.equal(blockHolds(block, { path: "b.ts", side: "new", line: 2 }), false);
  const [first] = block.chunks;
  assert.equal(blockHolds({ ...block, chunks: [{ ...first, start: 0, end: 2 }] }, { path: "a.ts", side: "new", line: 2 }), false);
});

test("a line shows in the block changing it, else in one showing its file, preferring the given section", () => {
  const [block] = fullBlocks(DIFF);
  const [first] = block.chunks;
  const other = { ...block, chunks: [] };
  const sections = [[other], [block], [other]];
  assert.deepEqual(blockFor(sections, { path: "a.ts", side: "new", line: 2 }, 2), { section: 1, block: 0 });
  assert.deepEqual(blockFor(sections, { path: "a.ts", side: "new", line: 1 }, 2), { section: 2, block: 0 });
  assert.deepEqual(blockFor(sections, { path: "a.ts", side: "new", line: 1 }, 0), { section: 0, block: 0 });
  assert.equal(blockFor([[{ ...block, chunks: [first] }]], { path: "b.ts", side: "new", line: 1 }, 0), null);
});

test("removals split by an addition each start at their own old line", () => {
  const changes = diffLineChanges(
    parseDiff(
      ["diff --git a/a.ts b/a.ts", "--- a/a.ts", "+++ b/a.ts", "@@ -1,2 +1,1 @@", "-a", "+b", "-c", ""].join("\n"),
    ),
  );
  assert.deepEqual([...(changes.get("a.ts")?.removed ?? [])], [
    [1, { oldStart: 1, lines: ["a"] }],
    [2, { oldStart: 2, lines: ["c"] }],
  ]);
});
