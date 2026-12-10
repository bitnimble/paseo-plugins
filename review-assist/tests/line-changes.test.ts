import assert from "node:assert/strict";
import { test } from "node:test";
import { changesInModel, diffLineChanges } from "../client/line-changes";
import { parseDiff } from "../kit/shared/diff";

test("added lines and removed lines are placed by the new line they sit before", () => {
  const changes = diffLineChanges(
    parseDiff(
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
    ),
  );
  assert.deepEqual([...changes.keys()], ["a.ts"]);
  const file = changes.get("a.ts");
  assert.deepEqual([...(file?.added ?? [])], [2]);
  assert.deepEqual([...(file?.removed ?? [])], [
    [2, ["two"]],
    [4, ["four"]],
    [8, ["nine", "ten"]],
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
  assert.deepEqual([...(changes.get("end.ts")?.removed ?? [])], [[2, ["last"]]]);
  assert.deepEqual([...(changes.get("empty.ts")?.removed ?? [])], [[1, ["only"]]]);
});

test("in a model holding only some of the file's lines, changes follow those lines", () => {
  const changes = {
    added: new Set([2, 9]),
    removed: new Map([
      [4, ["gone"]],
      [5, ["hidden"]],
      [7, ["also gone"]],
      [1, ["first"]],
    ]),
  };
  // Model lines 1-3 hold file lines 1-3, model line 4 holds none, model lines 5-6 hold file lines 7-8.
  const placed = changesInModel(changes, [1, 2, 3, null, 7, 8]);
  assert.deepEqual(placed.added, [2]);
  assert.deepEqual(placed.removed, [
    { afterLine: 3, lines: ["gone"] },
    { afterLine: 4, lines: ["also gone"] },
    { afterLine: 0, lines: ["first"] },
  ]);
  assert.deepEqual(changesInModel(changes, null).removed[0], { afterLine: 3, lines: ["gone"] });
});
