import assert from "node:assert/strict";
import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { readImage } from "../kit/server/images";

test("an image file is read as a data URI of its type, and anything else, by name or by link, is refused", async () => {
  const directory = await mkdtemp(join(tmpdir(), "markdown-review-images-"));
  try {
    await writeFile(join(directory, "dot.PNG"), Buffer.from([1, 2, 3]));
    await writeFile(join(directory, "secret.txt"), "secret");
    await symlink(join(directory, "secret.txt"), join(directory, "secret.png"));

    assert.deepEqual(await readImage(join(directory, "dot.PNG")), { uri: "data:image/png;base64,AQID" });
    await assert.rejects(readImage(join(directory, "secret.txt")), /isn't an image/);
    await assert.rejects(readImage(join(directory, "secret.png")), /isn't an image/);
    await assert.rejects(readImage(join(directory, "missing.png")), /ENOENT/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
