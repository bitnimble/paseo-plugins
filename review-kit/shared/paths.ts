/**
 * The absolute path `href` points to from the file at `from`; null for a URL or an empty path. A leading
 * slash is from `root`, as on GitHub.
 */
export function linkedPath(from: string, root: string, href: string): string | null {
  const target = safeDecode(href.replace(/[?#].*$/, ""));
  if (target === "" || /^[a-z][a-z\d+.-]*:/i.test(target)) return null;
  const base = target.startsWith("/") ? root : from.slice(0, from.lastIndexOf("/"));
  const parts: string[] = [];
  for (const part of `${base}/${target}`.split("/")) {
    if (part === "..") parts.pop();
    else if (part !== "." && part !== "") parts.push(part);
  }
  return `/${parts.join("/")}`;
}

function safeDecode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}
