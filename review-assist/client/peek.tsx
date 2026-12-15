import type { PluginTheme } from "@getpaseo/plugin";
import { Icon, Markdown, ScrollView } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { Fragment, type ReactNode, createContext, useContext, useMemo, useRef, useState } from "react";
import {
  type LayoutChangeEvent,
  type ScrollView as NativeScrollView,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { usePackedRpc } from "../kit/client/packed";
import { CODE_SURFACE, MONOSPACE, diffAlpha, tint } from "../kit/client/palette";
import { messageOf } from "../kit/shared/errors";
import type { LspPosition } from "../shared/lsp";
import { type PeekLocation, type PeekOutcome, peekRpc } from "../shared/protocol";
import { fontSizes } from "../kit/client/font-sizes";
import { type CodeMetrics, codeMetrics, numberGutterWidth } from "./diff-styles";
import type { LineChanges } from "./line-changes";
import type { CodeSource } from "./monaco/review-monaco";
import { type SyntaxPalette, coloredTokens } from "../kit/client/syntax-colors";
import { codePieces, expandTabs, wordAt } from "./syntax";

/** Set once the project is trusted, for language features against its language servers. */
export const LanguageFeatures = createContext<{
  readonly projectId: string;
  /** The review's changes, by path, for peeks to mark. */
  readonly changes: ReadonlyMap<string, LineChanges>;
} | null>(null);

export interface PeekTarget {
  /** 1-based. */
  readonly line: number;
  readonly character: number;
  readonly word: string;
}

const MATCH_ALPHA = 0.3;
const VISIBLE_LINES = 14;
const LINES_ABOVE_DEFINITION = 2;

export function PeekView({
  source,
  projectId,
  path,
  target,
  theme,
  palette,
  followed,
  onFollow,
  onClose,
}: {
  source: CodeSource;
  projectId: string;
  path: string;
  target: PeekTarget;
  theme: PluginTheme;
  palette: SyntaxPalette | null;
  /** A definition followed from inside the peek, shown in place of `target`'s. */
  followed: PeekAt | null;
  onFollow(at: PeekAt): void;
  onClose(): void;
}) {
  const styles = useMemo(() => createPeekStyles(theme), [theme]);
  const changes = useContext(LanguageFeatures)?.changes;
  const at = followed ?? { tree: source.tree, path, target };
  const outcome = usePeek(source.root, projectId, at);
  const [shown, setShown] = useState(0);
  const locations = outcome?.status === "ok" ? outcome.locations : [];
  const location: PeekLocation | undefined = locations[Math.min(shown, locations.length - 1)];
  const hover = outcome?.status === "ok" ? outcome.hover : null;
  const { name, directory } = location == null ? { name: at.target.word, directory: "" } : splitPath(location.path);
  const meta = locations.length > 1 ? `${shown + 1} of ${locations.length} definitions` : "";
  const iconColor = theme.colors.foregroundMuted;

  return (
    <View style={styles.frame} dataSet={CODE_SURFACE}>
      <View style={styles.head}>
        <Text style={styles.title} numberOfLines={1}>
          <Text style={styles.filename}>{name}</Text>
          {directory === "" ? null : <Text style={styles.description}>{` ${directory}`}</Text>}
          {meta === "" ? null : <Text style={styles.description}>{` - ${meta}`}</Text>}
        </Text>
        {locations.length > 1 ? (
          <>
            <HeadAction
              icon="ChevronUp"
              label="Previous definition"
              color={iconColor}
              onPress={() => setShown((shown + locations.length - 1) % locations.length)}
            />
            <HeadAction
              icon="ChevronDown"
              label="Next definition"
              color={iconColor}
              onPress={() => setShown((shown + 1) % locations.length)}
            />
          </>
        ) : null}
        <HeadAction icon="X" label="Close" color={iconColor} onPress={onClose} />
      </View>
      {hover == null ? null : (
        <View style={styles.hover}>
          <Markdown>{hover}</Markdown>
        </View>
      )}
      {location == null ? (
        <Text style={styles.message}>{peekMessage(outcome, at.target.word)}</Text>
      ) : (
        <PeekLines
          key={`${location.path}:${location.range.start.line}:${location.range.start.character}`}
          location={location}
          changes={changes?.get(location.path)}
          palette={palette}
          styles={styles}
          onFollow={(line, text, character) => {
            const word = wordAt(text, character);
            if (word == null) return;
            setShown(0);
            onFollow({
              // As the excerpt was read: other files from disk, which holds ones the tree lacks, as node_modules.
              tree: location.path === at.path ? at.tree : null,
              path: location.path,
              target: { line: line + 1, character: word.start, word: word.text },
            });
          }}
        />
      )}
    </View>
  );
}

export interface PeekAt {
  readonly tree: string | null;
  readonly path: string;
  readonly target: PeekTarget;
}

function usePeek(root: string, projectId: string, { tree, path, target }: PeekAt): PeekOutcome | null {
  const read = usePackedRpc(peekRpc);
  const position: LspPosition = { line: target.line - 1, character: target.character };
  const query = useQuery({
    queryKey: ["review-peek", root, tree, path, position.line, position.character],
    queryFn: () => read({ projectId, root, tree, path, position }),
    // Windowing remounts the row as it scrolls back in: keep an answer rather than reloading, but ask again after
    // a failure or an empty one, as from a language server still starting.
    staleTime: ({ state }) => (state.data?.status === "ok" && state.data.locations.length > 0 ? Infinity : 0),
  });
  if (query.error != null) return { status: "failed", error: messageOf(query.error) };
  return query.data ?? null;
}

function peekMessage(outcome: PeekOutcome | null, word: string): string {
  if (outcome == null) return "Finding the definition…";
  if (outcome.status === "unsupported") return "No language server for this file.";
  if (outcome.status === "failed") return outcome.error;
  return `No definition found for '${word}'`;
}

function HeadAction({ icon, label, color, onPress }: { icon: string; label: string; color: string; onPress(): void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} hitSlop={8} onPress={onPress} style={{ padding: 3 }}>
      <Icon name={icon} size={14} color={color} />
    </Pressable>
  );
}

function PeekLines({
  location,
  changes,
  palette,
  styles,
  onFollow,
}: {
  location: PeekLocation;
  changes: LineChanges | undefined;
  palette: SyntaxPalette | null;
  styles: PeekStyles;
  /** `line` is 0-based. */
  onFollow(line: number, text: string, at: number): void;
}) {
  const { first, lines, tokens, range } = location;
  const gutter = numberGutterWidth(styles.metrics, String(first + lines.length).length);
  const scroller = useRef<NativeScrollView>(null);
  const placed = useRef(false);
  const top = Math.max(first, range.start.line - LINES_ABOVE_DEFINITION);
  const placeAt = (event: LayoutChangeEvent): void => {
    if (placed.current) return;
    placed.current = true;
    scroller.current?.scrollTo({ y: event.nativeEvent.layout.y, animated: false });
  };
  const removed = (before: number): ReactNode =>
    changes?.removed.get(before)?.lines.map((text, i) => (
      <View key={`removed:${before}:${i}`} style={styles.removedRow}>
        <Text style={[styles.number, { width: gutter }]} />
        <Text style={styles.code}>{expandTabs(text)}</Text>
      </View>
    ));
  return (
    <ScrollView ref={scroller} style={styles.body} contentContainerStyle={styles.lines} nestedScrollEnabled>
      {lines.map((text, i) => {
        const number = first + i;
        const encoded = tokens?.[i];
        const colored = encoded == null || palette == null ? [{ text, color: null }] : coloredTokens(encoded, text, palette);
        const start = number === range.start.line ? range.start.character : 0;
        const end = number === range.end.line ? range.end.character : text.length;
        const matched = number >= range.start.line && number <= range.end.line && end > start ? [{ start, end }] : [];
        return (
          <Fragment key={number}>
            {removed(number + 1)}
            <View
              style={changes?.added.has(number + 1) === true ? styles.addedRow : styles.row}
              onLayout={number === top ? placeAt : undefined}
            >
              <Text style={[styles.number, { width: gutter }]}>{number + 1}</Text>
              <Text style={styles.code}>
                {codePieces(colored, matched, true).map((piece) => (
                  <Text
                    key={piece.start}
                    style={[piece.color == null ? undefined : { color: piece.color }, piece.marked && styles.match]}
                    onLongPress={piece.word ? () => onFollow(number, text, piece.start) : undefined}
                  >
                    {expandTabs(piece.text)}
                  </Text>
                ))}
              </Text>
            </View>
          </Fragment>
        );
      })}
      {removed(first + lines.length + 1)}
    </ScrollView>
  );
}

function splitPath(path: string): { name: string; directory: string } {
  const slash = path.lastIndexOf("/");
  return slash < 0 ? { name: path, directory: "" } : { name: path.slice(slash + 1), directory: path.slice(0, slash) };
}

type PeekStyles = ReturnType<typeof createPeekStyles>;

function createPeekStyles(theme: PluginTheme) {
  const metrics = codeMetrics(theme);
  return { metrics, ...createPeekSheet(theme, metrics) };
}

function createPeekSheet(theme: PluginTheme, metrics: CodeMetrics) {
  const { colors } = theme;
  const alpha = diffAlpha(theme);
  const { lineHeight } = metrics;
  const frameWidth = Math.round(lineHeight / 9);
  const sm = fontSizes(theme).sm;
  const code = { fontFamily: MONOSPACE, ...metrics } as const;
  return StyleSheet.create({
    frame: {
      borderTopWidth: frameWidth,
      borderBottomWidth: frameWidth,
      borderColor: colors.accent,
      backgroundColor: colors.surface1,
    },
    head: {
      flexDirection: "row",
      alignItems: "center",
      gap: 2,
      minHeight: Math.ceil(lineHeight * 1.2),
      paddingLeft: 20,
      paddingRight: 4,
      backgroundColor: colors.surface2,
    },
    title: { flex: 1, fontSize: sm },
    filename: { color: colors.foreground },
    description: { fontSize: sm * 0.9, color: colors.foregroundMuted },
    hover: {
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    message: { ...code, paddingHorizontal: 20, paddingVertical: 6, color: colors.foregroundMuted },
    body: { maxHeight: VISIBLE_LINES * lineHeight },
    lines: { paddingVertical: 2 },
    row: { flexDirection: "row" },
    addedRow: { flexDirection: "row", backgroundColor: tint(colors.statusSuccess, alpha.addLine) },
    removedRow: { flexDirection: "row", minHeight: lineHeight, backgroundColor: tint(colors.statusDanger, alpha.delLine) },
    number: { ...code, color: colors.foregroundMuted, textAlign: "right", paddingRight: 7 },
    code: { ...code, flex: 1, flexShrink: 1, paddingHorizontal: 8, color: colors.foreground },
    match: { backgroundColor: tint(colors.accent, MATCH_ALPHA) },
  });
}
