import { readFile, realpath } from "node:fs/promises";
import { dirname, relative } from "node:path";
import { repoRoot } from "../kit/server/repo";
import { isMarkdownPath } from "../shared/links";

export async function locateDocument(path: string): Promise<{ root: string; path: string }> {
  const real = await realpath(path);
  const directory = dirname(real);
  const root = await repoRoot(directory).catch(() => directory);
  return { root, path: relative(root, real) };
}

export async function readDocument(path: string): Promise<{ text: string }> {
  // The real path: a markdown-named link to another kind of file is still that file.
  const real = await realpath(path);
  if (!isMarkdownPath(real)) throw new Error(`${path} isn't a markdown document.`);
  return { text: await readFile(real, "utf8") };
}
