import type { PluginTheme } from "@getpaseo/plugin";
import { openExternalUrl } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Fragment, type ReactNode, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  type GestureResponderEvent,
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
import {
  type MarkdownBlock,
  type MarkdownEntry,
  type MarkdownOutcome,
  type MarkdownRun,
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
import { MermaidDiagram } from "./mermaid-view";
import { usePackedRpc } from "./packed";
import { type Anchor, type Cell, type Link, type MenuItem, type MenuSection, type RowTouch, RowTouchContext, SELECTABLE_FIELDS, SelectableText, TouchMenu } from "./markdown-touch";
import { CODE_SURFACE, IN_SCOPE_ALPHA, MONOSPACE, diffAlpha, tint } from "./palette";
import { type SyntaxPalette, coloredTokens, useSyntaxPalette } from "./syntax-colors";
import { hasMouse, selectedTextIn } from "./web";

const CONTEXT_BLOCKS = 2;
const HEADING_SIZES = [24, 20, 17, 15, 14, 13];
const LIST_INDENT = 22;
const THIN_SPACE = String.fromCharCode(0x2009);
const TEXT_LINE = 21;
const CODE_LINE = 18;
const CODE_PADDING = 6;
const ENTRY_PADDING = 4;
const HEADING_GAP = 4;
const TABLE_CELL_PADDING = 4;
const TAP_AFTER_SELECTION_MS = 400;

type Row =
  | { readonly kind: "entry"; readonly entry: MarkdownEntry; readonly index: number }
  | { readonly kind: "hidden"; readonly count: number; readonly run: number };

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
}: {
  block: FileBlock;
  text: FileText;
  theme: PluginTheme;
  comments: FileComments;
  view: MarkdownView;
  noteStyle: TextStyle;
  fallback: ReactNode;
  linkOpener: LinkOpener;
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
}: {
  theme: PluginTheme;
  block: FileBlock;
  sides: BlockSides;
  entries: readonly MarkdownEntry[];
  comments: FileComments;
  view: MarkdownView;
  linkOpener: LinkOpener;
}) {
  const styles = useMemo(() => createStyles(theme), [theme]);
  const palette = useSyntaxPalette(theme);
  const [expanded, setExpanded] = useState<ReadonlySet<number>>(new Set());
  const placement = useMemo(() => placeCards(fileCards(comments), entries, sides), [comments, entries, sides]);
  const pinned = useMemo(() => new Set([...placement.byEntry.keys(), ...placement.byRow.keys()]), [placement]);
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
  return (
    <View style={styles.document}>
      {rowsOf(entries, view === "diff" ? expanded : null, pinned).map((row) =>
        row.kind === "entry" ? (
          <Fragment key={row.index}>
            <EntryView
              theme={theme}
              styles={styles}
              palette={palette}
              entry={row.entry}
              gutter={gutter}
              linkOpener={linkOpener}
              rowCards={placement.byRow.get(row.index) ?? null}
              slot={slot}
            />
            {(placement.byEntry.get(row.index) ?? []).map(slot)}
          </Fragment>
        ) : (
          <Pressable
            key={`hidden:${row.run}`}
            accessibilityRole="button"
            style={styles.hidden}
            onPress={() => setExpanded((runs) => new Set(runs).add(row.run))}
          >
            <Icon name="ChevronsUpDown" size={12} color={theme.colors.foregroundMuted} />
            <Text style={styles.hiddenLabel}>
              {row.count === 1 ? "1 unchanged block" : `${row.count} unchanged blocks`}
            </Text>
          </Pressable>
        ),
      )}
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
      rows.push({ kind: "hidden", count: hideTo - hideFrom, run: start });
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
  rowCards,
  slot,
}: {
  theme: PluginTheme;
  styles: MarkdownStyles;
  palette: SyntaxPalette | null;
  entry: MarkdownEntry;
  gutter: Gutter;
  linkOpener: LinkOpener;
  rowCards: ReadonlyMap<number, Card[]> | null;
  slot(card: Card): ReactNode;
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
  if (spans == null || (block.kind !== "code" && block.kind !== "table")) {
    return (
      <View style={container}>
        <CommentRow
          theme={theme}
          styles={styles}
          span={entry.lines}
          gutter={gutter}
          firstLine={firstLine(block)}
          style={styles.blockRow}
        >
          {framed(styles, entry, true, <BlockView theme={theme} styles={styles} palette={palette} block={block} linkOpener={linkOpener} />)}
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
        <CodeLineView theme={theme} styles={styles} palette={palette} line={block.lines[row]} />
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
        />
      </View>
    );
  return (
    <View style={container}>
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
                  ? { offset: top ? CODE_PADDING : 0, height: CODE_LINE }
                  : { offset: TABLE_CELL_PADDING + StyleSheet.hairlineWidth, height: TEXT_LINE }
              }
              markedCell={markedCell(row) != null}
              style={[row === 0 && styles.firstRow, row === last && styles.lastRow]}
            >
              {framed(styles, entry, row === 0, rowView(row, top, breaksAfter(row)))}
            </CommentRow>
            {(rowCards?.get(row) ?? []).map(slot)}
          </Fragment>
        );
      })}
    </View>
  );
}

/** Where a block's first line sits, to centre the "+" on. */
function firstLine(block: MarkdownBlock): { offset: number; height: number } {
  switch (block.kind) {
    case "heading":
      return { offset: HEADING_GAP, height: headingLineHeight(headingSize(block.depth)) };
    case "code":
      return { offset: CODE_PADDING, height: CODE_LINE };
    case "table":
      return { offset: TABLE_CELL_PADDING + StyleSheet.hairlineWidth, height: TEXT_LINE };
    case "text":
    case "rule":
      return { offset: 0, height: TEXT_LINE };
  }
}

function headingSize(depth: number): number {
  return HEADING_SIZES[Math.min(depth, HEADING_SIZES.length) - 1];
}

function headingLineHeight(fontSize: number): number {
  return Math.round(fontSize * 1.35);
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
}: {
  theme: PluginTheme;
  styles: MarkdownStyles;
  palette: SyntaxPalette | null;
  block: MarkdownBlock;
  linkOpener: LinkOpener;
}) {
  switch (block.kind) {
    case "heading": {
      const fontSize = headingSize(block.depth);
      const size = { fontSize, lineHeight: headingLineHeight(fontSize) };
      return <Runs theme={theme} style={[styles.heading, size]} runs={block.runs} linkOpener={linkOpener} />;
    }
    case "text":
      return <Runs theme={theme} style={styles.text} runs={block.runs} linkOpener={linkOpener} />;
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
            />
          ))}
        </View>
      );
    case "rule":
      return <View style={styles.rule} />;
  }
}

function TableRowView({
  theme,
  styles,
  block,
  row,
  top,
  markedCell = null,
  linkOpener,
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
              style={[
                styles.text,
                row.header && styles.strong,
                { textAlign: column?.align ?? "left" },
                (row.change === "removed" || column?.change === "removed") && styles.struck,
              ]}
              runs={cell}
              linkOpener={linkOpener}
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
}: {
  theme: PluginTheme;
  styles: MarkdownStyles;
  palette: SyntaxPalette | null;
  line: CodeLine;
}) {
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
        : line.tokens == null || palette == null
          ? line.text
          : coloredTokens(line.tokens, line.text, palette).map((token, at) => (
              <Text key={at} style={token.color == null ? undefined : { color: token.color }}>
                {token.text}
              </Text>
            ))}
    </SelectableText>
  );
}

function Runs({
  theme,
  style,
  runs,
  linkOpener,
  cell = null,
}: {
  theme: PluginTheme;
  style: StyleProp<TextStyle>;
  runs: readonly MarkdownRun[];
  linkOpener: LinkOpener;
  /** The index of the table cell they fill, which a tap comments on alone. */
  cell?: number | null;
}) {
  const { colors } = theme;
  const text = runsText(runs);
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
            return (
              <Fragment key={index}>
                {leadOf(runs, index) === "" ? null : leadOf(runs, index)}
                <Text
                  accessibilityRole={open == null ? undefined : "link"}
                  // Taps in a selectable field reach the field, which lists the links instead.
                  onPress={SELECTABLE_FIELDS ? undefined : (open ?? undefined)}
                  style={{
                    fontWeight: run.strong ? "700" : undefined,
                    fontStyle: run.em || run.image ? "italic" : undefined,
                    fontFamily: run.code ? MONOSPACE : undefined,
                    color: run.image ? colors.foregroundMuted : run.href != null ? colors.accent : undefined,
                    textDecorationLine:
                      run.strike || run.change === "removed" ? "line-through" : open != null ? "underline" : undefined,
                    backgroundColor:
                      changeTint(theme, run.change, "mark") ?? (run.code ? colors.surface2 : undefined),
                  }}
                >
                  {shownOf(run)}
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
  const { colors } = theme;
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
    marker: { width: LIST_INDENT, fontSize: 14, lineHeight: TEXT_LINE, color: colors.foregroundMuted },
    fill: { flex: 1, minWidth: 0 },
    quote: { borderLeftWidth: 3, borderLeftColor: colors.border, paddingLeft: 10 },
    heading: { fontWeight: "600", color: colors.foreground, marginTop: HEADING_GAP },
    text: { fontSize: 14, lineHeight: TEXT_LINE, color: colors.foreground },
    strong: { fontWeight: "700" },
    struck: { textDecorationLine: "line-through" },
    codeRun: { backgroundColor: colors.surface1, overflow: "hidden" },
    codeTop: { borderTopLeftRadius: 6, borderTopRightRadius: 6, paddingTop: CODE_PADDING },
    codeBottom: { borderBottomLeftRadius: 6, borderBottomRightRadius: 6, paddingBottom: CODE_PADDING },
    codeLine: {
      fontFamily: MONOSPACE,
      fontSize: 12,
      lineHeight: CODE_LINE,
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
    note: { fontSize: 12, lineHeight: 18, color: colors.foregroundMuted },
    hidden: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 16, paddingVertical: 6 },
    hiddenLabel: { fontSize: 12, color: colors.foregroundMuted },
  });
}
