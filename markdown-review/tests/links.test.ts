import assert from "node:assert/strict";
import { test } from "node:test";
import { linkedDocument } from "../shared/links";

test("links to markdown documents resolve from the linking document, or from the root with a leading slash", () => {
  const from = "/repo/docs/guide/plan.md";
  assert.equal(linkedDocument(from, "/repo", "next.md"), "/repo/docs/guide/next.md");
  assert.equal(linkedDocument(from, "/repo", "./a/../b%20c.md#part"), "/repo/docs/guide/b c.md");
  assert.equal(linkedDocument(from, "/repo", "../../README.markdown?plain=1"), "/repo/README.markdown");
  assert.equal(linkedDocument(from, "/repo", "/docs/index.md"), "/repo/docs/index.md");
  assert.equal(linkedDocument(from, "/repo", "../../../../../up.md"), "/up.md");
  assert.equal(linkedDocument(from, "/repo", "bad%E0%A4%A.md"), "/repo/docs/guide/bad%E0%A4%A.md");
});

test("links to anything but a markdown document are left alone", () => {
  const from = "/repo/plan.md";
  for (const href of ["#heading", "https://x.test/a.md", "mailto:a@x.test", "src/app.ts", ""]) {
    assert.equal(linkedDocument(from, "/repo", href), null, href);
  }
});
