import { linkedPath } from "../kit/shared/paths";

export function isMarkdownPath(path: string): boolean {
  return /\.(md|markdown)$/i.test(path);
}

/** The absolute path of the markdown document `href` links to from the document at `from`; null for links elsewhere. */
export function linkedDocument(from: string, root: string, href: string): string | null {
  const target = linkedPath(from, root, href);
  return target != null && isMarkdownPath(target) ? target : null;
}
