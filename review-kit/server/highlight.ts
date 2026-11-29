import { highlightCode, isLanguageSupported, resolveSyntaxColors } from "@getpaseo/highlight";
import { StreamLanguage, type StreamParser } from "@codemirror/language";
import { kotlin, scala } from "@codemirror/legacy-modes/mode/clike";
import { clojure } from "@codemirror/legacy-modes/mode/clojure";
import { cmake } from "@codemirror/legacy-modes/mode/cmake";
import { diff } from "@codemirror/legacy-modes/mode/diff";
import { dockerFile } from "@codemirror/legacy-modes/mode/dockerfile";
import { erlang } from "@codemirror/legacy-modes/mode/erlang";
import { groovy } from "@codemirror/legacy-modes/mode/groovy";
import { haskell } from "@codemirror/legacy-modes/mode/haskell";
import { julia } from "@codemirror/legacy-modes/mode/julia";
import { lua } from "@codemirror/legacy-modes/mode/lua";
import { nginx } from "@codemirror/legacy-modes/mode/nginx";
import { perl } from "@codemirror/legacy-modes/mode/perl";
import { powerShell } from "@codemirror/legacy-modes/mode/powershell";
import { properties } from "@codemirror/legacy-modes/mode/properties";
import { protobuf } from "@codemirror/legacy-modes/mode/protobuf";
import { r } from "@codemirror/legacy-modes/mode/r";
import { ruby } from "@codemirror/legacy-modes/mode/ruby";
import { shell } from "@codemirror/legacy-modes/mode/shell";
import { msSQL, mySQL, pgSQL, plSQL, sqlite, standardSQL } from "@codemirror/legacy-modes/mode/sql";
import { toml } from "@codemirror/legacy-modes/mode/toml";
import { highlightTree, tagHighlighter, tags } from "@lezer/highlight";
import { HIGHLIGHT_STYLES, type LineTokens } from "../shared/protocol";

type LegacyMode = typeof standardSQL;

interface Token {
  text: string;
  style: string | null;
}

export const MAX_HIGHLIGHTED_CHARS = 2_000_000;
const STYLE_INDEX = new Map<string, number>(HIGHLIGHT_STYLES.map((style, index) => [style, index]));
const FENCE_EXTENSIONS: Readonly<Record<string, string>> = {
  javascript: "js",
  typescript: "ts",
  python: "py",
  rust: "rs",
  golang: "go",
  csharp: "cs",
  "c#": "cs",
  "c++": "cpp",
  objc: "m",
  "objective-c": "m",
  elixir: "ex",
  markdown: "md",
  jsonc: "json",
  json5: "json",
};
const FENCE_MODES: Readonly<Record<string, LegacyMode>> = {
  sql: standardSQL,
  postgres: pgSQL,
  postgresql: pgSQL,
  pgsql: pgSQL,
  psql: pgSQL,
  mysql: mySQL,
  mariadb: mySQL,
  sqlite: sqlite,
  plsql: plSQL,
  tsql: msSQL,
  mssql: msSQL,
  sh: shell,
  bash: shell,
  zsh: shell,
  shell: shell,
  console: shell,
  ruby: ruby,
  rb: ruby,
  kotlin: kotlin,
  kt: kotlin,
  kts: kotlin,
  scala: scala,
  dockerfile: dockerFile,
  docker: dockerFile,
  toml: toml,
  lua: lua,
  perl: perl,
  pl: perl,
  powershell: powerShell,
  ps1: powerShell,
  pwsh: powerShell,
  r: r,
  diff: diff,
  patch: diff,
  haskell: haskell,
  hs: haskell,
  clojure: clojure,
  clj: clojure,
  erlang: erlang,
  erl: erlang,
  ini: properties,
  properties: properties,
  nginx: nginx,
  protobuf: protobuf,
  proto: protobuf,
  groovy: groovy,
  gradle: groovy,
  julia: julia,
  jl: julia,
  cmake: cmake,
};
const roleHighlighter = tagHighlighter([
  { tag: tags.keyword, class: "keyword" },
  { tag: tags.comment, class: "comment" },
  { tag: tags.string, class: "string" },
  { tag: tags.number, class: "number" },
  { tag: [tags.literal, tags.atom], class: "literal" },
  { tag: tags.function(tags.variableName), class: "function" },
  { tag: tags.definition(tags.variableName), class: "definition" },
  { tag: tags.className, class: "class" },
  { tag: tags.typeName, class: "type" },
  { tag: tags.tagName, class: "tag" },
  { tag: tags.attributeName, class: "attribute" },
  { tag: tags.propertyName, class: "property" },
  { tag: tags.variableName, class: "variable" },
  { tag: tags.operator, class: "operator" },
  { tag: tags.punctuation, class: "punctuation" },
  { tag: tags.regexp, class: "regexp" },
  { tag: tags.escape, class: "escape" },
  { tag: tags.meta, class: "meta" },
  { tag: tags.heading, class: "heading" },
  { tag: [tags.link, tags.url], class: "link" },
]);
const languages = new Map<LegacyMode, StreamLanguage<unknown>>();

/** Null for a language the highlighter lacks, or a file too large to highlight. */
export function highlightFile(text: string, path: string): LineTokens | null {
  if (!isLanguageSupported(path) || text.length > MAX_HIGHLIGHTED_CHARS) return null;
  return encodeTokens(highlightCode(text, path));
}

/** A fenced code block's lines, by the fence's language name or extension. */
export function highlightFenced(text: string, language: string | null): LineTokens | null {
  if (language == null) return null;
  const name = language.toLowerCase();
  const mode = Object.hasOwn(FENCE_MODES, name) ? FENCE_MODES[name] : null;
  const extension = Object.hasOwn(FENCE_EXTENSIONS, name) ? FENCE_EXTENSIONS[name] : name;
  if (mode == null) return highlightFile(text, `code.${extension}`);
  if (text.length > MAX_HIGHLIGHTED_CHARS) return null;
  return encodeTokens(highlightStream(text, mode));
}

export function syntaxPalette(scheme: "dark" | "light"): Record<string, string> {
  // Paseo's default highlight theme; plugins are not told which one the user picked.
  return resolveSyntaxColors("one", scheme);
}

export function encodeTokens(lines: readonly (readonly Token[])[]): LineTokens {
  return lines.map((tokens) =>
    tokens.flatMap((token) => [token.text.length, token.style == null ? -1 : (STYLE_INDEX.get(token.style) ?? -1)]),
  );
}

function highlightStream(code: string, mode: LegacyMode): Token[][] {
  let language = languages.get(mode);
  if (language == null) {
    // Same parser, typed against @codemirror/streamparser's own copy of StringStream.
    language = StreamLanguage.define(mode as unknown as StreamParser<unknown>);
    languages.set(mode, language);
  }
  const styles: (string | null)[] = Array.from({ length: code.length }, () => null);
  highlightTree(language.parser.parse(code), roleHighlighter, (from, to, style) => styles.fill(style, from, to));
  let offset = 0;
  return code.split("\n").map((line) => {
    const tokens: Token[] = [];
    for (let i = 0; i < line.length; i++) {
      const style = styles[offset + i];
      const last = tokens.at(-1);
      if (last != null && last.style === style) last.text += line[i];
      else tokens.push({ text: line[i], style });
    }
    offset += line.length + 1;
    return tokens;
  });
}
