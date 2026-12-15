import type { PluginFontSizes, PluginTheme } from "@getpaseo/plugin";
import { openExternalUrl, useRpc, useSettings } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Fragment, type ReactNode, useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  type GestureResponderEvent,
  Image,
  Pressable,
  type StyleProp,
  StyleSheet,
  Text,
  type TextStyle,
  View,
  type ViewStyle,
} from "react-native";
import type { FileBlock } from "../shared/blocks";
import { messageOf } from "../shared/errors";
import { hashText } from "../shared/hash";
import { markdownSettings } from "../shared/markdown-settings";
import { linkedPath } from "../shared/paths";
import {
  type MarkdownBlock,
  type MarkdownEntry,
  type MarkdownOutcome,
  type MarkdownRun,
  imageRpc,
  markdownRpc,
} from "../shared/protocol";
import { type BlockSides, type SideLine, blockSides } from "../shared/sides";
import {
  type Card,
  CommentSlot,
  type FileComments,
  UnplacedCards,
  cardKey,
  cardLine,
  draftScope,
  fileCards,
  inScope,
} from "./comments";
import type { FileText } from "./file-text";
import { useImageSize } from "./image-size";
import { codeLineHeight, fontSizes, textLineHeight } from "./font-sizes";
import { type MarkdownFind, useFindState } from "./markdown-find";
import { MermaidDiagram } from "./mermaid-view";
import { usePackedRpc } from "./packed";
import { Reveal } from "./keyboard";
import { type Anchor, type Cell, type Link, type MenuItem, type MenuSection, type RowTouch, RowTouchContext, SELECTABLE_FIELDS, SelectableText, TouchMenu } from "./markdown-touch";
import { CODE_SURFACE, IN_SCOPE_ALPHA, MONOSPACE, diffAlpha, linkColor, tint } from "./palette";
import { type SyntaxPalette, coloredTokens, useSyntaxPalette } from "./syntax-colors";
import { HOVER_LINK, hasMouse, installLinkStyle, selectedTextIn } from "./web";

const CONTEXT_BLOCKS = 2;
const HEADING_SCALES = [1.6, 1.4, 1.2, 1.1, 1, 1];
const LIST_INDENT = 22;
const THIN_SPACE = String.fromCharCode(0x2009);
const CODE_PADDING = 6;
const ENTRY_PADDING = 4;
const HEADING_GAP = 4;
const TABLE_CELL_PADDING = 4;
const TAP_AFTER_SELECTION_MS = 400;
const MIN_FOLDABLE_ROWS = 6;
const MAX_IMAGE_HEIGHT = 320;
const REMOTE_IMAGE = /^(https?|data):/i;
const WEB_IMAGE_HOST = /^https?:\/\/([^/?#]+)/i;

type Row =
  | { readonly kind: "entry"; readonly entry: MarkdownEntry; readonly index: number }
  | { readonly kind: "hidden"; readonly from: number; readonly count: number; readonly run: number };

type MarkdownStyles = ReturnType<typeof createStyles>;
type CodeBlock = Extract<MarkdownBlock, { kind: "code" }>;
type TableBlock = Extract<MarkdownBlock, { kind: "table" }>;
type CodeLine = CodeBlock["lines"][number];
type Span = NonNullable<MarkdownEntry["lines"]>;

/** `diff` folds unchanged blocks away from the changes; `document` shows every block. */
export type MarkdownView = "diff" | "document";

/** What pressing a link does; null leaves it unpressable. */
export type LinkOpener = (href: string) => (() => void) | null;

export const openExternalLink: LinkOpener = (href) =>
  /^https?:\/\//i.test(href) ? () => void openExternalUrl(href) : null;

/** Where the document is on the daemon host, which its relative image paths start from. */
export interface DocumentLocation {
  readonly path: string;
  readonly root: string;
}

interface Gutter {
  readonly mouse: boolean;
  /** The cell of `span`'s table row the open comment was started on by tapping it. */
  markedCell(span: Span): number | null;
  covered(span: Span): boolean;
  compose(span: Span, extend: boolean): void;
  /** A press on a line's "+" starts a range that hovering other lines stretches until `release`. */
  grab(span: Span, extend: boolean, excerpt: string | null): void;
  drag(span: Span): void;
  release(): void;
  touch(at: TouchedRow): RowTouch;
  /** What a tap or selection in `row` offers, if one is open there. */
  menu(row: string): MenuSection[] | null;
  closeMenu(): void;
}

interface TouchedRow {
  readonly row: string;
  readonly span: Span | null;
}

type Touched = TouchedRow &
  (
    | { readonly kind: "tap"; readonly owner: string; readonly cell: Cell | null; readonly links: readonly Link[] }
    | { readonly kind: "selection"; readonly owner: string; readonly text: string }
  );

/** A find match in one entry's text: `row` is a code line or table row, `cell` a table cell. */
interface FoundMatch {
  readonly entry: number;
  readonly row: number | null;
  readonly cell: number | null;
  readonly start: number;
  readonly end: number;
}

interface FindMark {
  readonly start: number;
  readonly end: number;
  readonly current: boolean;
}

type MarksOf = (row: number | null, cell: number | null) => readonly FindMark[];

interface Placement {
  readonly byEntry: ReadonlyMap<number, Card[]>;
  /** Cards under one line of a code block: by entry, then by the line's index in the block. */
  readonly byRow: ReadonlyMap<number, ReadonlyMap<number, Card[]>>;
  readonly unplaced: Card[];
}

export function MarkdownBody({
  block,
  text,
  theme,
  comments,
  view,
  noteStyle,
  fallback,
  linkOpener,
  location,
  find,
}: {
  block: FileBlock;
  text: FileText;
  theme: PluginTheme;
  comments: FileComments;
  view: MarkdownView;
  noteStyle: TextStyle;
  fallback: ReactNode;
  linkOpener: LinkOpener;
  location: DocumentLocation;
  find: MarkdownFind | null;
}) {
  // The file's previous text, standing in while its new one loads, doesn't match the new hunks.
  const current = text.status === "ready" && !text.previous ? text.text : null;
  const sides = useMemo(() => (current == null ? null : blockSides(block, current, false)), [block, current]);
  const { outcome, pending } = useMarkdownDiff(sides?.original.text ?? null, sides?.modified.text ?? null);
  // Entries, and an open comment, index the sides they came from: the last matching pair stays while the next loads.
  const shown = useRef<{ sides: BlockSides; entries: readonly MarkdownEntry[] } | null>(null);
  if (sides != null && outcome?.status === "ready" && !pending) shown.current = { sides, entries: outcome.entries };
  const reason =
    text.status === "failed"
      ? text.error
      : outcome?.status === "unavailable"
        ? outcome.reason
        : view === "diff" && outcome?.status === "ready" && outcome.entries.every(({ change }) => change === "same")
          ? "Only the markdown source changed, not how it reads."
          : null;
  if (reason != null) {
    return (
      <>
        <Text style={noteStyle}>{reason}</Text>
        {fallback}
      </>
    );
  }
  if (shown.current == null) return <Text style={noteStyle}>Rendering the markdown…</Text>;
  return (
    <MarkdownEntries
      theme={theme}
      block={block}
      sides={shown.current.sides}
      entries={shown.current.entries}
      comments={comments}
      view={view}
      linkOpener={linkOpener}
      location={location}
      find={find}
    />
  );
}

function useMarkdownDiff(
  before: string | null,
  after: string | null,
): { outcome: MarkdownOutcome | null; pending: boolean } {
  const diff = usePackedRpc(markdownRpc);
  const hashes = useMemo(() => [hashText(before ?? ""), hashText(after ?? "")], [before, after]);
  const query = useQuery({
    queryKey: ["review-markdown", ...hashes],
    queryFn: () => diff({ before: before ?? "", after: after ?? "" }),
    enabled: before != null && after != null,
    staleTime: Infinity,
    placeholderData: keepPreviousData,
  });
  const pending = query.isPlaceholderData;
  if (query.data != null) return { outcome: query.data, pending };
  return { outcome: query.error == null ? null : { status: "unavailable", reason: messageOf(query.error) }, pending };
}

function MarkdownEntries({
  theme,
  block,
  sides,
  entries,
  comments,
  view,
  linkOpener,
  location,
  find,
}: {
  theme: PluginTheme;
  block: FileBlock;
  sides: BlockSides;
  entries: readonly MarkdownEntry[];
  comments: FileComments;
  view: MarkdownView;
  linkOpener: LinkOpener;
  location: DocumentLocation;
  find: MarkdownFind | null;
}) {
  const styles = useMemo(() => createStyles(theme), [theme]);
  const palette = useSyntaxPalette(theme);
  useEffect(installLinkStyle, []);
  const keys = useMemo(() => entryKeys(entries), [entries]);
  const finding = useFindState(find);
  const matches = useMemo(
    () => findMatches(entries, finding.open ? finding.query : ""),
    [entries, finding.open, finding.query],
  );
  useEffect(() => find?.setCount(matches.length), [find, matches.length]);
  const current = matches.at(finding.index) ?? null;
  const [expandedKeys, setExpandedKeys] = useState<ReadonlySet<string>>(new Set());
  const [collapsedKeys, setCollapsedKeys] = useState<ReadonlySet<string>>(new Set());
  const expanded = indicesOf(keys, expandedKeys);
  const collapsed = openedTo(entries, indicesOf(keys, collapsedKeys), current?.entry ?? null);
  const placement = useMemo(() => placeCards(fileCards(comments), entries, sides), [comments, entries, sides]);
  const pinned = useMemo(() => new Set([...placement.byEntry.keys(), ...placement.byRow.keys()]), [placement]);
  const shownPinned = current == null ? pinned : new Set(pinned).add(current.entry);
  const matchesAt = useMemo(() => {
    const byText = new Map<string, FoundMatch[]>();
    for (const match of matches) {
      const key = textKey(match.entry, match.row, match.cell);
      const found = byText.get(key);
      if (found == null) byText.set(key, [match]);
      else found.push(match);
    }
    return byText;
  }, [matches]);
  const marksOf = (entry: number): MarksOf => (row, cell) =>
    (matchesAt.get(textKey(entry, row, cell)) ?? []).map((match) => ({
      start: match.start,
      end: match.end,
      current: match === current,
    }));
  const scope = draftScope(block.file, comments.draft, [sides.original.lines, sides.modified.lines]);
  const grabbed = useRef<{ span: Span; excerpt: string | null } | null>(null);
  const [touched, setTouched] = useState<Touched | null>(null);
  const selected = useRef<{ owner: string; text: string | null; dismissedAt: number } | null>(null);
  const [cellComposed, setCellComposed] = useState<{ span: Span; cell: Cell } | null>(null);
  const compose = (span: Span, extend: boolean, excerpt: string | null = null, cell: Cell | null = null) => {
    setTouched(null);
    selected.current = null;
    setCellComposed(cell == null ? null : { span, cell });
    comments.compose(sideLines(sides, span.side), span.start, span.end, extend, cell?.text ?? excerpt);
  };
  const { draft } = comments;
  const widenable = (span: Span | null): span is Span =>
    span != null &&
    draft?.kind === "new" &&
    draft.lines === sideLines(sides, span.side) &&
    !(draft.start <= span.start && draft.end >= span.end);
  const tap = (target: Omit<Extract<Touched, { kind: "tap" }>, "kind">) => {
    const selection = selected.current;
    // Releasing a long-press that selected text, or a tap that dismissed a selection, is no tap.
    if (selection?.owner === target.owner && (selection.text != null || Date.now() - selection.dismissedAt < TAP_AFTER_SELECTION_MS)) {
      return;
    }
    const links = target.links.filter(({ href }) => linkOpener(href) != null);
    if (links.length === 0 && !widenable(target.span)) {
      setTouched(null);
      if (target.span != null) compose(target.span, false, null, target.cell);
      return;
    }
    setTouched((current) => (current?.kind === "tap" && current.owner === target.owner ? null : { kind: "tap", ...target, links }));
  };
  const menuSections = (open: Touched): MenuSection[] => {
    const { span } = open;
    if (open.kind === "selection") {
      return span == null
        ? []
        : [{ title: "Actions", items: [{ label: "Comment on selection", detail: null, onPress: () => compose(span, false, open.text) }] }];
    }
    const links: MenuItem[] = open.links.map(({ text, href }) => ({
      label: text,
      detail: href,
      onPress: () => {
        setTouched(null);
        linkOpener(href)?.();
      },
    }));
    const actions: MenuItem[] = [
      ...(span == null
        ? []
        : [{ label: open.cell != null ? "Comment on this cell" : "Comment here", detail: null, onPress: () => compose(span, false, null, open.cell) }]),
      ...(widenable(span) ? [{ label: "Widen comment to here", detail: null, onPress: () => compose(span, true) }] : []),
    ];
    return [
      { title: "Links", items: links },
      { title: "Actions", items: actions },
    ].filter(({ items }) => items.length > 0);
  };
  const gutter: Gutter = {
    mouse: hasMouse(),
    markedCell: (span) => {
      const composed = cellComposed;
      if (composed == null || scope?.excerpt !== composed.cell.text) return null;
      const same = composed.span.side === span.side && composed.span.start === span.start && composed.span.end === span.end;
      return same && gutter.covered(span) ? composed.cell.index : null;
    },
    touch: (at) => ({
      tap: (owner, cell, links) => tap({ ...at, owner, cell, links }),
      select: (owner, text) => {
        const previous = selected.current;
        if (text != null) {
          selected.current = { owner, text, dismissedAt: 0 };
          setTouched({ kind: "selection", ...at, owner, text });
          return;
        }
        if (previous?.owner !== owner || previous.text == null) return;
        selected.current = { owner, text: null, dismissedAt: Date.now() };
        setTouched((current) => (current?.kind === "selection" && current.owner === owner ? null : current));
      },
    }),
    menu: (row) => {
      if (touched?.row !== row) return null;
      const sections = menuSections(touched);
      return sections.length === 0 ? null : sections;
    },
    closeMenu: () => setTouched(null),
    covered: (span) =>
      scope != null &&
      sideLines(sides, span.side)
        .slice(span.start, span.end + 1)
        .some((line) => inScope(scope, line)),
    compose,
    grab: (span, extend, excerpt) => {
      grabbed.current = extend ? null : { span, excerpt };
      compose(span, extend, excerpt);
    },
    drag: (span) => {
      const from = grabbed.current;
      if (from == null || from.span.side !== span.side) return;
      if (from.span.start === span.start && from.span.end === span.end) {
        compose(span, false, from.excerpt);
        return;
      }
      const start = Math.min(from.span.start, span.start);
      compose({ side: span.side, start, end: Math.max(from.span.end, span.end) }, false);
    },
    release: () => {
      grabbed.current = null;
    },
  };
  const slot = (card: Card) => (
    <CommentSlot
      key={cardKey(card)}
      theme={theme}
      file={block.file}
      card={card}
      comments={comments}
      widenHint={SELECTABLE_FIELDS ? "Tap another block to widen" : "Long-press another block to widen"}
    />
  );
  const toggle = (index: number) =>
    setCollapsedKeys((current) => {
      const next = new Set(current);
      if (!next.delete(keys[index])) next.add(keys[index]);
      return next;
    });
  const cardsOf = (index: number): Card[] => [
    ...[...(placement.byRow.get(index)?.values() ?? [])].flat(),
    ...(placement.byEntry.get(index) ?? []),
  ];
  const hidden = hiddenBySections(entries, collapsed);
  return (
    <View style={styles.document}>
      {rowsOf(entries, view === "diff" ? expanded : null, shownPinned).map((row) => {
        if (row.kind === "entry") {
          if (hidden.has(row.index)) return null;
          const end = sectionEnd(entries, row.index);
          const folded = collapsed.has(row.index);
          return (
            <Fragment key={row.index}>
              <EntryView
                theme={theme}
                styles={styles}
                palette={palette}
                entry={row.entry}
                gutter={gutter}
                linkOpener={linkOpener}
                location={location}
                rowCards={placement.byRow.get(row.index) ?? null}
                slot={slot}
                folded={folded}
                sectionLines={end > row.index + 1 ? sourceLines(entries.slice(row.index + 1, end)) : null}
                onToggle={() => toggle(row.index)}
                marks={marksOf(row.index)}
                current={current?.entry === row.index ? current : null}
                moves={finding.moves}
              />
              {(placement.byEntry.get(row.index) ?? []).map(slot)}
              {folded ? range(row.index + 1, end).flatMap(cardsOf).map(slot) : null}
            </Fragment>
          );
        }
        if (range(row.from, row.from + row.count).every((index) => hidden.has(index))) return null;
        return (
          <Pressable
            key={`hidden:${row.run}`}
            accessibilityRole="button"
            style={styles.hidden}
            onPress={() => setExpandedKeys((runs) => new Set(runs).add(keys[row.run]))}
          >
            <Icon name="ChevronsUpDown" size={12} color={theme.colors.foregroundMuted} />
            <Text style={styles.hiddenLabel}>
              {row.count === 1 ? "1 unchanged block" : `${row.count} unchanged blocks`}
            </Text>
          </Pressable>
        );
      })}
      <UnplacedCards theme={theme} block={block} cards={placement.unplaced} comments={comments} />
    </View>
  );
}

function sideLines(sides: BlockSides, side: "old" | "new"): readonly SideLine[] {
  return side === "new" ? sides.modified.lines : sides.original.lines;
}

/** A code block's lines or a table's rows, each commented on alone; null for a block commented on whole. */
function rowSpans(entry: MarkdownEntry): (Span | null)[] | null {
  const { block } = entry;
  const rows = block.kind === "table" ? block.rows : block.kind === "code" && !isMermaid(block) ? block.lines : null;
  return (
    rows?.map(({ change, line }) => {
      if (line == null) return null;
      const side = entry.lines?.side === "old" || change === "removed" ? "old" : "new";
      return { side, start: line, end: line };
    }) ?? null
  );
}

function isMermaid(block: CodeBlock): boolean {
  return block.language?.toLowerCase() === "mermaid";
}

/** Each card under the code line, table row or block holding its line, or the nearest block above it. */
function placeCards(cards: readonly Card[], entries: readonly MarkdownEntry[], sides: BlockSides): Placement {
  const byEntry = new Map<number, Card[]>();
  const byRow = new Map<number, Map<number, Card[]>>();
  const unplaced: Card[] = [];
  const blockRows = entries.flatMap((entry, index) =>
    (rowSpans(entry) ?? []).flatMap((span, row) => (span == null ? [] : [{ entry: index, row, span }])),
  );
  const above = (line: number, side: "old" | "new") =>
    entries.findLastIndex((entry) => entry.lines?.side === side && entry.lines.start <= line);
  for (const card of cards) {
    const onNew = cardLine(card, sides.modified.lines);
    const onOld = cardLine(card, sides.original.lines);
    const row =
      blockRows.find(({ span }) => span.side === "new" && span.start === onNew) ??
      blockRows.find(({ span }) => span.side === "old" && span.start === onOld);
    if (row != null) {
      const rows = byRow.get(row.entry) ?? new Map<number, Card[]>();
      rows.set(row.row, [...(rows.get(row.row) ?? []), card]);
      byRow.set(row.entry, rows);
      continue;
    }
    const index = entryFor(onNew, onOld);
    if (index < 0) unplaced.push(card);
    else byEntry.set(index, [...(byEntry.get(index) ?? []), card]);
  }
  return { byEntry, byRow, unplaced };

  function entryFor(onNew: number, onOld: number): number {
    if (onNew >= 0) return above(onNew, "new");
    if (onOld < 0) return -1;
    const removed = above(onOld, "old");
    if (removed >= 0 && (entries[removed].lines?.end ?? -1) >= onOld) return removed;
    // A removed line of an edited block: the block is the one above where the new text resumes.
    const resumes = sides.original.lines.slice(onOld).find(({ newNumber }) => newNumber != null)?.newNumber;
    const next = sides.modified.lines.findIndex(({ newNumber }) => resumes != null && newNumber === resumes);
    return above((next < 0 ? sides.modified.lines.length : next) - 1, "new");
  }
}

/** Past the last entry of the section a heading at `index` starts: up to the next heading as high or higher. */
function sectionEnd(entries: readonly MarkdownEntry[], index: number): number {
  const { block } = entries[index];
  if (block.kind !== "heading") return index + 1;
  const next = entries.findIndex(
    (entry, at) => at > index && entry.block.kind === "heading" && entry.block.depth <= block.depth,
  );
  return next < 0 ? entries.length : next;
}

/** Every case-insensitive occurrence of `query` in the text the entries show, in document order. */
function findMatches(entries: readonly MarkdownEntry[], query: string): FoundMatch[] {
  if (query === "") return [];
  // Regex, not toLowerCase: lowercasing can change length ("İ"), shifting every offset after it.
  const needle = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu");
  return entries.flatMap((entry, index) =>
    searchedTexts(entry.block).flatMap(({ row, cell, text }) =>
      [...text.matchAll(needle)].map((found) => ({
        entry: index,
        row,
        cell,
        start: found.index,
        end: found.index + found[0].length,
      })),
    ),
  );
}

function textKey(entry: number, row: number | null, cell: number | null): string {
  return `${entry}:${row}:${cell}`;
}

/** As `Runs`, `CodeLineView` and `TableRowView` render them, so match offsets index their text. */
function searchedTexts(block: MarkdownBlock): { row: number | null; cell: number | null; text: string }[] {
  switch (block.kind) {
    case "heading":
      return [{ row: null, cell: null, text: runsText(block.runs) }];
    case "text":
      return [{ row: null, cell: null, text: runsText(block.runs.filter((run) => !isShownImage(run))) }];
    case "code":
      return isMermaid(block) ? [] : block.lines.map(({ text }, row) => ({ row, cell: null, text }));
    case "table":
      return block.rows.flatMap(({ cells }, row) => cells.map((runs, cell) => ({ row, cell, text: runsText(runs) })));
    case "rule":
      return [];
  }
}

/** `collapsed` without the folds that hide the entry at `revealed`; a folded heading still shows itself. */
function openedTo(entries: readonly MarkdownEntry[], collapsed: ReadonlySet<number>, revealed: number | null): ReadonlySet<number> {
  if (revealed == null) return collapsed;
  const hidesItself = entries[revealed]?.block.kind !== "heading";
  return new Set(
    [...collapsed].filter(
      (index) => !(index === revealed && hidesItself) && !(index < revealed && revealed < sectionEnd(entries, index)),
    ),
  );
}

function sourceLines(entries: readonly MarkdownEntry[]): number {
  return entries.reduce((total, { lines }) => total + (lines == null ? 0 : lines.end - lines.start + 1), 0);
}

function hiddenBySections(entries: readonly MarkdownEntry[], collapsed: ReadonlySet<number>): Set<number> {
  const hidden = new Set<number>();
  for (const index of collapsed) {
    if (entries[index]?.block.kind === "heading") range(index + 1, sectionEnd(entries, index)).forEach((at) => hidden.add(at));
  }
  return hidden;
}

/** Each entry by its kind and text, numbered among those alike, so folds stay on their block as the file changes. */
function entryKeys(entries: readonly MarkdownEntry[]): string[] {
  const seen = new Map<string, number>();
  return entries.map(({ block }) => {
    const key = `${block.kind}:${hashText(blockText(block))}`;
    const count = seen.get(key) ?? 0;
    seen.set(key, count + 1);
    return `${key}:${count}`;
  });
}

function blockText(block: MarkdownBlock): string {
  switch (block.kind) {
    case "heading":
    case "text":
      return runsText(block.runs);
    case "code":
      return block.lines.map(({ text }) => text).join("\n");
    case "table":
      return block.rows.map(({ cells }) => cells.map(runsText).join("|")).join("\n");
    case "rule":
      return "";
  }
}

function indicesOf(keys: readonly string[], chosen: ReadonlySet<string>): Set<number> {
  return new Set(range(0, keys.length).filter((index) => chosen.has(keys[index])));
}

function range(from: number, to: number): number[] {
  return Array.from({ length: Math.max(0, to - from) }, (_, k) => from + k);
}

/** What a block large enough to fold is called, and how much of it there is; null for one too small. */
function foldable(block: MarkdownBlock): { what: string; size: string } | null {
  if (block.kind === "code" && isMermaid(block)) return { what: "diagram", size: "mermaid diagram" };
  const images = block.kind === "text" ? block.runs.filter(isShownImage) : [];
  if (images.length === 1) return { what: "image", size: images[0].text === "" ? "image" : `image · ${images[0].text}` };
  if (images.length > 1) return { what: "images", size: `${images.length} images` };
  if (block.kind === "code" && block.lines.length >= MIN_FOLDABLE_ROWS) {
    return { what: "code block", size: `${block.language ?? "code"} · ${block.lines.length} lines` };
  }
  const bodyRows = block.kind === "table" ? block.rows.filter(({ header }) => !header).length : 0;
  return bodyRows >= MIN_FOLDABLE_ROWS ? { what: "table", size: `table · ${bodyRows} rows` } : null;
}

/** Long runs of unchanged blocks folded down to the few beside each change, until expanded or commented on; null `expanded` folds none. */
function rowsOf(
  entries: readonly MarkdownEntry[],
  expanded: ReadonlySet<number> | null,
  pinned: ReadonlySet<number>,
): Row[] {
  const rows: Row[] = [];
  const show = (from: number, to: number) => {
    for (let index = from; index < to; index++) rows.push({ kind: "entry", entry: entries[index], index });
  };
  let start = 0;
  while (start < entries.length) {
    let end = start + 1;
    const same = entries[start].change === "same";
    while (same && end < entries.length && entries[end].change === "same") end++;
    const hideFrom = start === 0 ? 0 : start + CONTEXT_BLOCKS;
    const hideTo = end === entries.length ? end : end - CONTEXT_BLOCKS;
    const isPinned = [...pinned].some((index) => index >= hideFrom && index < hideTo);
    if (expanded == null || !same || hideTo - hideFrom < 2 || expanded.has(start) || isPinned) {
      show(start, end);
    } else {
      show(start, hideFrom);
      rows.push({ kind: "hidden", from: hideFrom, count: hideTo - hideFrom, run: start });
      show(hideTo, end);
    }
    start = end;
  }
  return rows;
}

function EntryView({
  theme,
  styles,
  palette,
  entry,
  gutter,
  linkOpener,
  location,
  rowCards,
  slot,
  folded,
  sectionLines,
  onToggle,
  marks,
  current,
  moves,
}: {
  theme: PluginTheme;
  styles: MarkdownStyles;
  palette: SyntaxPalette | null;
  entry: MarkdownEntry;
  gutter: Gutter;
  linkOpener: LinkOpener;
  location: DocumentLocation;
  rowCards: ReadonlyMap<number, Card[]> | null;
  slot(card: Card): ReactNode;
  folded: boolean;
  /** The source lines of the blocks under a heading, up to the next heading as high; null for no section. */
  sectionLines: number | null;
  onToggle(): void;
  marks: MarksOf;
  /** The current find match, when it's in this entry. */
  current: FoundMatch | null;
  moves: number;
}) {
  const { colors } = theme;
  const { change, block } = entry;
  const bar =
    change === "added"
      ? colors.statusSuccess
      : change === "removed"
        ? colors.statusDanger
        : change === "changed"
          ? colors.statusWarning
          : "transparent";
  const fill = change === "added" || change === "removed" ? changeTint(theme, change, "block") : undefined;
  const spans = rowSpans(entry);
  const container = [styles.entry, { borderLeftColor: bar, backgroundColor: fill }];
  const fold = foldable(block);
  const foldHeader =
    fold == null ? null : (
      <View style={[styles.row, styles.firstRow, folded && styles.lastRow]}>
        <View style={styles.gutter} />
        <View style={styles.fill}>
          {framed(
            styles,
            entry,
            true,
            <FoldToggle theme={theme} styles={styles} folded={folded} what={fold.what} label={fold.size} onPress={onToggle} />,
          )}
        </View>
      </View>
    );
  if (fold != null && folded) {
    return (
      <View style={container}>
        {foldHeader}
        {[...(rowCards?.values() ?? [])].flat().map(slot)}
      </View>
    );
  }
  if (spans == null || (block.kind !== "code" && block.kind !== "table")) {
    const content = (
      <BlockView
        theme={theme}
        styles={styles}
        palette={palette}
        block={block}
        linkOpener={linkOpener}
        location={location}
        marks={marks}
      />
    );
    return (
      <View style={container}>
        {foldHeader}
        <CommentRow
          theme={theme}
          styles={styles}
          span={entry.lines}
          gutter={gutter}
          firstLine={firstLine(styles, block)}
          revealed={current == null ? null : moves}
          style={styles.blockRow}
        >
          {framed(
            styles,
            entry,
            fold == null,
            block.kind === "heading" && sectionLines != null ? (
              <View style={styles.section}>
                <View style={styles.fill}>{content}</View>
                <FoldToggle
                  theme={theme}
                  styles={styles}
                  folded={folded}
                  what={`section ${runsText(block.runs).trim()}`}
                  label={folded ? (sectionLines === 1 ? "~1 line" : `~${sectionLines} lines`) : null}
                  onPress={onToggle}
                />
              </View>
            ) : (
              content
            ),
          )}
        </CommentRow>
      </View>
    );
  }
  const last = spans.length - 1;
  const breaksAfter = (row: number) => row === last || (rowCards?.get(row)?.length ?? 0) > 0;
  const markedCell = (row: number): number | null => {
    const span = spans[row];
    return block.kind !== "table" || span == null ? null : gutter.markedCell(span);
  };
  const rowView = (row: number, top: boolean, bottom: boolean): ReactNode =>
    block.kind === "code" ? (
      <View dataSet={CODE_SURFACE} style={[styles.codeRun, top && styles.codeTop, bottom && styles.codeBottom]}>
        <CodeLineView theme={theme} styles={styles} palette={palette} line={block.lines[row]} marks={marks(row, null)} />
      </View>
    ) : (
      <View style={[styles.tableRun, top && styles.tableTop, bottom && styles.tableBottom]}>
        <TableRowView
          theme={theme}
          styles={styles}
          block={block}
          row={block.rows[row]}
          top={top}
          markedCell={markedCell(row)}
          linkOpener={linkOpener}
          marks={(cell) => marks(row, cell)}
        />
      </View>
    );
  const first = (row: number) => fold == null && row === 0;
  return (
    <View style={container}>
      {foldHeader}
      {spans.map((span, row) => {
        const top = row === 0 || breaksAfter(row - 1);
        return (
          <Fragment key={row}>
            <CommentRow
              theme={theme}
              styles={styles}
              span={span}
              gutter={gutter}
              firstLine={
                block.kind === "code"
                  ? { offset: top ? CODE_PADDING : 0, height: styles.lines.code }
                  : { offset: TABLE_CELL_PADDING + StyleSheet.hairlineWidth, height: styles.lines.text }
              }
              markedCell={markedCell(row) != null}
              revealed={current?.row === row ? moves : null}
              style={[first(row) && styles.firstRow, row === last && styles.lastRow]}
            >
              {framed(styles, entry, first(row), rowView(row, top, breaksAfter(row)))}
            </CommentRow>
            {(rowCards?.get(row) ?? []).map(slot)}
          </Fragment>
        );
      })}
    </View>
  );
}

function FoldToggle({
  theme,
  styles,
  folded,
  what,
  label,
  onPress,
}: {
  theme: PluginTheme;
  styles: MarkdownStyles;
  folded: boolean;
  what: string;
  label: string | null;
  onPress(): void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${folded ? "Expand" : "Collapse"} ${what}`}
      accessibilityState={{ expanded: !folded }}
      hitSlop={6}
      onPress={onPress}
      style={styles.toggle}
    >
      <Icon name={folded ? "ChevronRight" : "ChevronDown"} size={14} color={theme.colors.foregroundMuted} />
      {label == null ? null : <Text style={styles.toggleLabel}>{label}</Text>}
    </Pressable>
  );
}

/** Where a block's first line sits, to centre the "+" on. */
function firstLine(styles: MarkdownStyles, block: MarkdownBlock): { offset: number; height: number } {
  switch (block.kind) {
    case "heading":
      return { offset: HEADING_GAP, height: headingSize(styles, block.depth).lineHeight };
    case "code":
      return { offset: CODE_PADDING, height: styles.lines.code };
    case "table":
      return { offset: TABLE_CELL_PADDING + StyleSheet.hairlineWidth, height: styles.lines.text };
    case "text":
    case "rule":
      return { offset: 0, height: styles.lines.text };
  }
}

function headingSize(styles: MarkdownStyles, depth: number): { fontSize: number; lineHeight: number } {
  return styles.headings[Math.min(depth, styles.headings.length) - 1];
}

/** `content` inside its list item and quotes; only the `first` row of a block shows the item's marker. */
function framed(styles: MarkdownStyles, entry: MarkdownEntry, first: boolean, content: ReactNode): ReactNode {
  const { list, quote } = entry;
  let body = (
    <View style={[styles.item, { paddingLeft: list == null ? 0 : (list.depth - 1) * LIST_INDENT }]}>
      {list == null ? null : <Text style={styles.marker}>{first ? (list.marker ?? "") : ""}</Text>}
      <View style={styles.fill}>{content}</View>
    </View>
  );
  for (let level = 0; level < quote; level++) body = <View style={styles.quote}>{body}</View>;
  return body;
}

function CommentRow({
  theme,
  styles,
  span,
  gutter,
  firstLine: { offset, height },
  markedCell = false,
  revealed = null,
  style,
  children,
}: {
  theme: PluginTheme;
  styles: MarkdownStyles;
  /** Null for lines that weren't found, which have nowhere to anchor a comment. */
  span: Span | null;
  gutter: Gutter;
  firstLine: { offset: number; height: number };
  /** The open comment is on one of the row's cells, which marks itself instead of the row. */
  markedCell?: boolean;
  /** `FindState.moves` while the current find match is in this row, which scrolls into view on each. */
  revealed?: number | null;
  style: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const { colors } = theme;
  const [rowHovered, setRowHovered] = useState(false);
  const [buttonHovered, setButtonHovered] = useState(false);
  const [buttonFocused, setButtonFocused] = useState(false);
  const covered = span != null && gutter.covered(span);
  const showAdd = rowHovered || buttonHovered || buttonFocused || covered;
  const { mouse } = gutter;
  const row = useRef<View>(null);
  const selected = useRef<string | null>(null);
  const rowId = useId();
  const touch = gutter.touch({ row: rowId, span });
  const menu = gutter.menu(rowId);
  const menuOpen = menu != null;
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  useEffect(() => {
    setAnchor(null);
    if (menuOpen) row.current?.measureInWindow((x, y, _width, rowHeight) => setAnchor({ x, y, height: rowHeight }));
  }, [menuOpen]);
  const reveal = useContext(Reveal);
  useEffect(() => {
    if (revealed != null && row.current != null) reveal(row.current);
  }, [revealed, reveal]);
  return (
    <Pressable
      ref={row}
      disabled={span == null}
      focusable={!mouse}
      onHoverIn={() => {
        setRowHovered(true);
        if (span != null) gutter.drag(span);
      }}
      onHoverOut={() => setRowHovered(false)}
      onPress={mouse || span == null ? undefined : () => touch.tap(rowId, null, [])}
      onLongPress={mouse || span == null || SELECTABLE_FIELDS ? undefined : () => gutter.compose(span, true)}
      style={[
        styles.row,
        covered && !markedCell && { backgroundColor: tint(colors.accent, IN_SCOPE_ALPHA.fill) },
        mouse && styles.plainCursor,
        style,
      ]}
    >
      <View style={[styles.gutter, { marginTop: offset, height }]}>
        {mouse && span != null ? (
          // Kept mounted while hidden: rendered only on hover, it missed clicks.
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              span.start === span.end
                ? `Add a comment on line ${span.start + 1}`
                : `Add a comment on lines ${span.start + 1}–${span.end + 1}`
            }
            onHoverIn={() => {
              setButtonHovered(true);
              // Read on the way to the button: pressing it can clear the selection first.
              selected.current = selectedTextIn(row.current);
            }}
            onHoverOut={() => {
              setButtonHovered(false);
              selected.current = null;
            }}
            onFocus={() => setButtonFocused(true)}
            onBlur={() => setButtonFocused(false)}
            onPressIn={(event) => gutter.grab(span, widens(event), selected.current ?? selectedTextIn(row.current))}
            onPressOut={gutter.release}
            style={[styles.add, { backgroundColor: colors.accent, opacity: showAdd ? 1 : 0 }]}
          >
            <Icon name="Plus" size={12} color={colors.accentForeground} />
          </Pressable>
        ) : null}
      </View>
      <View style={styles.fill}>
        <RowTouchContext.Provider value={touch}>{children}</RowTouchContext.Provider>
        {menu == null ? null : <TouchMenu theme={theme} sections={menu} anchor={anchor} onClose={gutter.closeMenu} />}
      </View>
    </Pressable>
  );
}

function widens(event: GestureResponderEvent): boolean {
  const native = event.nativeEvent;
  return "shiftKey" in native && native.shiftKey === true;
}

/** Whole blocks and columns take the lighter tint, lines, rows and words the stronger one. */
function changeTint(
  theme: PluginTheme,
  change: "added" | "removed" | null,
  strength: "block" | "mark",
): string | undefined {
  if (change == null) return undefined;
  const alpha = diffAlpha(theme);
  return change === "added"
    ? tint(theme.colors.statusSuccess, strength === "block" ? alpha.addLine : alpha.addMark)
    : tint(theme.colors.statusDanger, strength === "block" ? alpha.delLine : alpha.delMark);
}

function BlockView({
  theme,
  styles,
  palette,
  block,
  linkOpener,
  location,
  marks,
}: {
  theme: PluginTheme;
  styles: MarkdownStyles;
  palette: SyntaxPalette | null;
  block: MarkdownBlock;
  linkOpener: LinkOpener;
  location: DocumentLocation;
  marks: MarksOf;
}) {
  switch (block.kind) {
    case "heading": {
      return (
        <Runs
          theme={theme}
          styles={styles}
          style={[styles.heading, headingSize(styles, block.depth)]}
          runs={block.runs}
          linkOpener={linkOpener}
          marks={marks(null, null)}
        />
      );
    }
    case "text": {
      const images = block.runs.filter(isShownImage);
      const words = block.runs.filter((run) => !isShownImage(run));
      const text = (
        <Runs theme={theme} styles={styles} style={styles.text} runs={words} linkOpener={linkOpener} marks={marks(null, null)} />
      );
      if (images.length === 0) return text;
      return (
        <View style={styles.figure}>
          {runsText(words).trim() === "" ? null : text}
          <View style={styles.images}>
            {images.map((run, index) => (
              <MarkdownImage key={index} theme={theme} styles={styles} run={run} location={location} />
            ))}
          </View>
        </View>
      );
    }
    case "code": {
      const code = <CodeView theme={theme} styles={styles} palette={palette} block={block} />;
      if (!isMermaid(block)) return code;
      const side = (dropped: "added" | "removed") =>
        block.lines.flatMap(({ text, change }) => (change === dropped ? [] : [text])).join("\n");
      return (
        <View style={styles.diagram}>
          <MermaidDiagram
            before={side("added")}
            source={side("removed")}
            theme={theme}
            noteStyle={styles.note}
            fallback={code}
          />
        </View>
      );
    }
    case "table":
      return (
        <View style={[styles.tableRun, styles.tableTop, styles.tableBottom]}>
          {block.rows.map((row, index) => (
            <TableRowView
              key={index}
              theme={theme}
              styles={styles}
              block={block}
              row={row}
              top={index === 0}
              linkOpener={linkOpener}
              marks={(cell) => marks(index, cell)}
            />
          ))}
        </View>
      );
    case "rule":
      return <View style={styles.rule} />;
  }
}

function MarkdownImage({
  theme,
  styles,
  run,
  location,
}: {
  theme: PluginTheme;
  styles: MarkdownStyles;
  run: MarkdownRun;
  location: DocumentLocation;
}) {
  const settings = useSettings(markdownSettings);
  const [tapped, setTapped] = useState(false);
  const host = run.href == null ? null : (WEB_IMAGE_HOST.exec(run.href)?.[1] ?? null);
  const waiting = host != null && !tapped && (settings.status !== "ready" || !settings.values.webImages);
  const source = useImageUri(waiting ? null : run.href, location);
  const measured = useImageSize(source.uri);
  const name = run.text === "" ? (run.href ?? "image") : run.text;
  if (waiting && settings.status !== "loading") {
    return (
      <Pressable accessibilityRole="button" accessibilityLabel={`Load image ${name}`} onPress={() => setTapped(true)} style={styles.toggle}>
        <Icon name="Image" size={14} color={theme.colors.foregroundMuted} />
        <Text style={styles.toggleLabel}>{`Load image ${name} from ${host}`}</Text>
      </Pressable>
    );
  }
  if (waiting) return <Text style={styles.note}>{`Loading image ${name}…`}</Text>;
  const failed = measured === "failed" || (measured != null && (measured.width === 0 || measured.height === 0));
  const problem = source.error ?? (failed ? "can't be shown" : null);
  if (problem != null) return <Text style={styles.note}>{`Image ${name}: ${problem}`}</Text>;
  if (measured == null || measured === "failed") return <Text style={styles.note}>{`Loading image ${name}…`}</Text>;
  const { width, height } = measured;
  return (
    <Image
      accessibilityLabel={name}
      source={{ uri: source.uri ?? undefined }}
      resizeMode="contain"
      style={[
        styles.image,
        { width: Math.min(width, (MAX_IMAGE_HEIGHT * width) / height), aspectRatio: width / height },
        run.change === "added" && { borderWidth: 2, borderColor: theme.colors.statusSuccess },
      ]}
    />
  );
}

/** A removed image's file is gone or replaced, so it stays a struck-through mention in the text. */
function isShownImage(run: MarkdownRun): boolean {
  return run.image && run.change !== "removed";
}

/** A relative source is read from the daemon host; one from the web, or inline data, is used as is. */
function useImageUri(src: string | null, location: DocumentLocation): { uri: string | null; error: string | null } {
  const read = useRpc(imageRpc);
  const remote = src != null && REMOTE_IMAGE.test(src);
  const path = src == null || remote ? null : linkedPath(location.path, location.root, src);
  const query = useQuery({
    queryKey: ["review-image", path],
    queryFn: () => read({ path: path ?? "" }),
    enabled: path != null,
    retry: false,
  });
  if (remote) return { uri: src, error: null };
  if (path == null) return { uri: null, error: "not a file or web address" };
  return { uri: query.data?.uri ?? null, error: query.error == null ? null : messageOf(query.error) };
}

function TableRowView({
  theme,
  styles,
  block,
  row,
  top,
  markedCell = null,
  linkOpener,
  marks,
}: {
  theme: PluginTheme;
  styles: MarkdownStyles;
  block: TableBlock;
  row: TableBlock["rows"][number];
  /** The first row of its piece of the table, under the table's own top border. */
  top: boolean;
  /** The cell the open comment is on. */
  markedCell?: number | null;
  linkOpener: LinkOpener;
  marks(cell: number): readonly FindMark[];
}) {
  return (
    <View style={[styles.tableRow, top && styles.tableRowTop, { backgroundColor: changeTint(theme, row.change, "mark") }]}>
      {row.cells.map((cell, index) => {
        const column = block.columns[index];
        const fill =
          index === markedCell
            ? tint(theme.colors.accent, IN_SCOPE_ALPHA.fill)
            : changeTint(theme, column?.change ?? null, "block");
        return (
          <View key={index} style={[styles.cell, { backgroundColor: fill }]}>
            <Runs
              cell={index}
              theme={theme}
              styles={styles}
              style={[
                styles.text,
                row.header && styles.strong,
                { textAlign: column?.align ?? "left" },
                (row.change === "removed" || column?.change === "removed") && styles.struck,
              ]}
              runs={cell}
              linkOpener={linkOpener}
              marks={marks(index)}
            />
          </View>
        );
      })}
    </View>
  );
}

function CodeView({
  theme,
  styles,
  palette,
  block,
}: {
  theme: PluginTheme;
  styles: MarkdownStyles;
  palette: SyntaxPalette | null;
  block: CodeBlock;
}) {
  return (
    <View dataSet={CODE_SURFACE} style={[styles.codeRun, styles.codeTop, styles.codeBottom]}>
      {block.lines.map((line, index) => (
        <CodeLineView key={index} theme={theme} styles={styles} palette={palette} line={line} />
      ))}
    </View>
  );
}

function CodeLineView({
  theme,
  styles,
  palette,
  line,
  marks = [],
}: {
  theme: PluginTheme;
  styles: MarkdownStyles;
  palette: SyntaxPalette | null;
  line: CodeLine;
  marks?: readonly FindMark[];
}) {
  const tokens = line.tokens == null || palette == null ? [{ text: line.text, color: null }] : coloredTokens(line.tokens, line.text, palette);
  let at = 0;
  return (
    <SelectableText
      style={[
        styles.codeLine,
        { backgroundColor: changeTint(theme, line.change, "mark") },
        line.change === "removed" && styles.struck,
      ]}
      text={line.text === "" ? " " : line.text}
      cell={null}
      links={[]}
    >
      {line.text === ""
        ? " "
        : tokens.map((token, index) => {
            const from = at;
            at += token.text.length;
            return (
              <Text key={index} style={token.color == null ? undefined : { color: token.color }}>
                {marked(styles, token.text, from, marks)}
              </Text>
            );
          })}
    </SelectableText>
  );
}

/** `text`, found at `from` in its whole, with the find marks over it picked out. */
function marked(styles: MarkdownStyles, text: string, from: number, marks: readonly FindMark[]): ReactNode {
  const to = from + text.length;
  const over = marks.filter(({ start, end }) => start < to && end > from);
  if (over.length === 0) return text;
  const pieces: ReactNode[] = [];
  let at = from;
  for (const mark of over) {
    const start = Math.max(mark.start, from);
    const end = Math.min(mark.end, to);
    if (start > at) pieces.push(text.slice(at - from, start - from));
    pieces.push(
      <Text key={start} style={mark.current ? styles.currentMatch : styles.match}>
        {text.slice(start - from, end - from)}
      </Text>,
    );
    at = end;
  }
  if (at < to) pieces.push(text.slice(at - from));
  return pieces;
}

function Runs({
  theme,
  styles,
  style,
  runs,
  linkOpener,
  cell = null,
  marks,
}: {
  theme: PluginTheme;
  styles: MarkdownStyles;
  style: StyleProp<TextStyle>;
  runs: readonly MarkdownRun[];
  linkOpener: LinkOpener;
  /** The index of the table cell they fill, which a tap comments on alone. */
  cell?: number | null;
  marks: readonly FindMark[];
}) {
  const { colors } = theme;
  const text = runsText(runs);
  const fontSize = StyleSheet.flatten(style)?.fontSize;
  const codeSize = fontSize == null ? undefined : Math.round(fontSize * styles.inlineCodeScale);
  let at = 0;
  return (
    <SelectableText
      style={style}
      text={text}
      cell={cell == null || text.trim() === "" ? null : { index: cell, text: text.trim() }}
      links={linksOf(runs)}
    >
      {runs.length === 0
        ? " "
        : runs.map((run, index) => {
            const open = run.href == null || run.image ? null : linkOpener(run.href);
            const lead = leadOf(runs, index);
            const from = at + lead.length;
            at = from + shownOf(run).length;
            return (
              <Fragment key={index}>
                {lead === "" ? null : lead}
                <Text
                  accessibilityRole={open == null ? undefined : "link"}
                  // Taps in a selectable field reach the field, which lists the links instead.
                  onPress={SELECTABLE_FIELDS ? undefined : (open ?? undefined)}
                  dataSet={open == null || run.strike || run.change === "removed" ? undefined : HOVER_LINK}
                  style={{
                    fontWeight: run.strong ? "700" : undefined,
                    fontStyle: run.em || run.image ? "italic" : undefined,
                    fontFamily: run.code ? MONOSPACE : undefined,
                    fontSize: run.code ? codeSize : undefined,
                    color: run.image ? colors.foregroundMuted : run.href != null ? styles.link.color : undefined,
                    textDecorationLine: run.strike || run.change === "removed" ? "line-through" : undefined,
                    backgroundColor:
                      changeTint(theme, run.change, "mark") ?? (run.code ? colors.surface2 : undefined),
                  }}
                >
                  {marked(styles, shownOf(run), from, marks)}
                </Text>
              </Fragment>
            );
          })}
    </SelectableText>
  );
}

/** As the runs render, to read a selection from. */
function runsText(runs: readonly MarkdownRun[]): string {
  return runs.length === 0 ? " " : runs.map((run, index) => leadOf(runs, index) + shownOf(run)).join("");
}

function leadOf(runs: readonly MarkdownRun[], index: number): string {
  return runs[index].change === "added" && runs[index - 1]?.change === "removed" ? THIN_SPACE : "";
}

function shownOf(run: MarkdownRun): string {
  return run.image ? `(image: ${run.text})` : run.text;
}

function linksOf(runs: readonly MarkdownRun[]): Link[] {
  const links: Link[] = [];
  runs.forEach((run, index) => {
    if (run.href == null || run.image) return;
    const last = links.at(-1);
    if (last != null && runs[index - 1]?.href === run.href) links[links.length - 1] = { ...last, text: last.text + run.text };
    else links.push({ text: run.text, href: run.href });
  });
  return links;
}

function createStyles(theme: PluginTheme) {
  const sizes = fontSizes(theme);
  const lines = { text: textLineHeight(sizes.content), code: codeLineHeight(sizes.code) };
  return {
    lines,
    headings: HEADING_SCALES.map((scale) => ({
      fontSize: Math.round(sizes.content * scale),
      lineHeight: Math.round(sizes.content * scale * 1.3),
    })),
    inlineCodeScale: sizes.code / sizes.content,
    ...createSheet(theme, sizes, lines),
  };
}

function createSheet(theme: PluginTheme, sizes: PluginFontSizes, lines: { text: number; code: number }) {
  const { colors } = theme;
  const { text: textLine, code: codeLine } = lines;
  return StyleSheet.create({
    document: { paddingVertical: 8 },
    entry: { borderLeftWidth: 3 },
    row: { flexDirection: "row", paddingRight: 16 },
    blockRow: { paddingVertical: ENTRY_PADDING },
    firstRow: { paddingTop: ENTRY_PADDING },
    lastRow: { paddingBottom: ENTRY_PADDING },
    plainCursor: { cursor: "auto" },
    gutter: { width: 24, alignItems: "center", justifyContent: "center", userSelect: "none" },
    add: { width: 16, height: 16, borderRadius: 4, alignItems: "center", justifyContent: "center" },
    item: { flexDirection: "row" },
    marker: { width: LIST_INDENT, fontSize: sizes.content, lineHeight: textLine, color: colors.foregroundMuted },
    fill: { flex: 1, minWidth: 0 },
    quote: { borderLeftWidth: 3, borderLeftColor: colors.border, paddingLeft: 10 },
    heading: { fontWeight: "600", color: colors.foreground, marginTop: HEADING_GAP },
    text: { fontSize: sizes.content, lineHeight: textLine, color: colors.foreground },
    strong: { fontWeight: "700" },
    struck: { textDecorationLine: "line-through" },
    codeRun: { backgroundColor: colors.surface1, overflow: "hidden" },
    codeTop: { borderTopLeftRadius: 6, borderTopRightRadius: 6, paddingTop: CODE_PADDING },
    codeBottom: { borderBottomLeftRadius: 6, borderBottomRightRadius: 6, paddingBottom: CODE_PADDING },
    codeLine: {
      fontFamily: MONOSPACE,
      fontSize: sizes.code,
      lineHeight: codeLine,
      paddingHorizontal: 10,
      color: colors.foreground,
    },
    tableRun: {
      borderLeftWidth: StyleSheet.hairlineWidth,
      borderRightWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
      overflow: "hidden",
    },
    tableTop: { borderTopWidth: StyleSheet.hairlineWidth, borderTopLeftRadius: 4, borderTopRightRadius: 4 },
    tableBottom: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomLeftRadius: 4, borderBottomRightRadius: 4 },
    tableRow: { flexDirection: "row", borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
    tableRowTop: { borderTopWidth: 0 },
    cell: { flex: 1, minWidth: 0, paddingHorizontal: 8, paddingVertical: TABLE_CELL_PADDING },
    rule: { height: 1, backgroundColor: colors.border, marginVertical: 10 },
    diagram: { gap: 6 },
    note: { fontSize: sizes.sm, lineHeight: textLineHeight(sizes.sm), color: colors.foregroundMuted },
    hidden: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 16, paddingVertical: 6 },
    hiddenLabel: { fontSize: sizes.sm, color: colors.foregroundMuted },
    section: { flexDirection: "row", alignItems: "center", gap: 8 },
    link: { color: linkColor(theme) },
    match: { backgroundColor: tint(colors.statusWarning, 0.35) },
    currentMatch: { backgroundColor: colors.statusWarning, color: colors.surface0 },
    figure: { gap: 6 },
    images: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
    image: { maxWidth: "100%", borderRadius: 8 },
    toggle: { flexDirection: "row", alignItems: "center", gap: 4, paddingVertical: 2 },
    toggleLabel: {
      fontSize: sizes.sm,
      lineHeight: Math.max(codeLine, textLineHeight(sizes.sm)),
      color: colors.foregroundMuted,
    },
  });
}
