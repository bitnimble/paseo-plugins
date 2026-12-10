import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { type ReactNode, memo, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Animated, Pressable, Text, View } from "react-native";
import type { CommentDraft } from "../kit/client/comments";
import { ChangeStats, FileLabel, Tabs } from "../kit/client/controls";
import { MarkdownBody, openExternalLink } from "../kit/client/markdown-view";
import { MermaidBody } from "../kit/client/mermaid-view";
import { STICKY } from "../kit/client/palette";
import type { SyntaxPalette } from "../kit/client/syntax-colors";
import { type CommentActions, fileComments } from "../kit/client/use-comment-drafts";
import { type FileBlock, blockCounts } from "../kit/shared/blocks";
import { type DiffFile, type DiffLine, isChange } from "../kit/shared/diff";
import type { DraftComment } from "../kit/shared/protocol";
import { MORE_CHANGES_STEP, blockHunks, changesThrough, changesToShow, shownChangeCount } from "../kit/shared/sides";
import type { ViewOptions } from "../shared/settings";
import { BinaryBody, LfsBody } from "./binary-view";
import type { LineReveal } from "./diff-list";
import { type DiffStyles, FILE_HEADER_HEIGHT } from "./diff-styles";
import { MonacoFileDiff, estimateHeight } from "./monaco-diff";
import type { CodeSource } from "./monaco/review-monaco";
import { NativeBody } from "./native-diff";
import { useFileText } from "./use-code";
import type { VisualView } from "./visual-view";
import { ContentTop, PinnedHeight, usePinnedAtTop } from "./windowed-rows";

const VISUAL_TABS = [
  { value: "visual", label: "Visual" },
  { value: "text", label: "Text" },
] as const;

interface FileBlockViewProps {
  readonly block: FileBlock;
  readonly foldKey: string;
  readonly source: CodeSource;
  readonly overflowHost: object | null;
  readonly collapsed: boolean;
  readonly changeLimit: number;
  readonly onChangeLimit: (foldKey: string, limit: number) => void;
  /** Null for files without a rendered diff. */
  readonly visual: VisualView | null;
  readonly onVisual: (foldKey: string, visual: VisualView) => void;
  /** Null hides the checkbox. */
  readonly viewed: boolean | null;
  readonly comments: readonly DraftComment[];
  readonly draft: CommentDraft | null;
  readonly reveal: LineReveal | null;
  readonly onRevealed: (nonce: number) => void;
  readonly actions: CommentActions;
  readonly onCollapse: (foldKey: string, collapsed: boolean) => void;
  readonly onViewed: (block: FileBlock, viewed: boolean) => void;
  readonly view: ViewOptions;
  readonly styles: DiffStyles;
  readonly theme: PluginTheme;
  readonly palette: SyntaxPalette | null;
}

export const FileBlockView = memo(function FileBlockView({
  block,
  foldKey,
  source,
  overflowHost,
  collapsed,
  changeLimit,
  onChangeLimit,
  visual,
  onVisual,
  viewed,
  comments,
  draft,
  reveal,
  onRevealed,
  actions,
  onCollapse,
  onViewed,
  view,
  styles,
  theme,
  palette,
}: FileBlockViewProps) {
  const { file } = block;
  const top = useContext(ContentTop);
  const [lead, setLead] = useState(FILE_HEADER_HEIGHT);
  const [height, setHeight] = useState(0);
  const pinned = usePinnedAtTop(top, collapsed ? 0 : height - lead);
  const moved = file.oldPath != null && file.oldPath !== file.path;
  const hasText = file.hunks.length > 0 && !file.binary && !file.lfs;
  const monaco = hasText && overflowHost != null && palette != null;
  const text = useFileText(source, file, (hasText || visual?.visual === true) && !collapsed);
  // New hunks laid over the file's previous text misplace lines: keep the last pair that agrees.
  const lastMatched = useRef<{ block: FileBlock; text: string } | null>(null);
  if (text.status === "ready" && !text.previous) lastMatched.current = { block, text: text.text };
  const matched = text.status !== "ready" ? null : text.previous ? lastMatched.current : { block, text: text.text };
  const commentsHere = useMemo(
    () => fileComments(file.path, foldKey, comments, draft, actions),
    [comments, draft, actions, file.path, foldKey],
  );
  const onlyWhitespace = useMemo(
    () =>
      !collapsed &&
      view.hideWhitespace &&
      block.chunks.some(({ hunk, start, end }) => hunk.lines.slice(start, end).some(isChange)) &&
      blockHunks(block, true).hunks.length === 0,
    [block, view.hideWhitespace, collapsed],
  );
  const commentReach = useMemo(
    () => (collapsed || comments.length === 0 ? 0 : changesThrough(block, view.hideWhitespace, onCommentedLine(comments))),
    [block, view.hideWhitespace, collapsed, comments],
  );
  const revealReach = useMemo(
    () => (collapsed || reveal == null ? 0 : changesToShow(block, view.hideWhitespace, reveal.line.side, reveal.line.line)),
    [block, view.hideWhitespace, collapsed, reveal],
  );
  useEffect(() => {
    // The reveal is dropped once shown: kept only by it, the lines it brought in would be cut again.
    if (revealReach > changeLimit) onChangeLimit(foldKey, revealReach);
  }, [revealReach, changeLimit, foldKey, onChangeLimit]);
  const limit = Math.max(changeLimit, commentReach, revealReach);
  const shownChanges = useMemo(
    () => (collapsed ? 0 : shownChangeCount(block, view.hideWhitespace)),
    [block, view.hideWhitespace, collapsed],
  );
  const hidden = Math.max(0, shownChanges - limit);
  const showMore = useCallback(() => onChangeLimit(foldKey, limit + MORE_CHANGES_STEP), [onChangeLimit, foldKey, limit]);
  const nativeBody = (
    <NativeBody
      block={block}
      source={source}
      view={view}
      styles={styles}
      theme={theme}
      palette={palette}
      comments={commentsHere}
      changeLimit={limit}
      onShowMore={showMore}
      hidden={hidden}
      text={matched?.block === block ? matched.text : null}
    />
  );

  return (
    <View onLayout={(event) => setHeight(event.nativeEvent.layout.height)}>
      <Animated.View
        onLayout={(event) => setLead(event.nativeEvent.layout.height)}
        style={[{ zIndex: 1, backgroundColor: theme.colors.surface0 }, pinned]}
        dataSet={STICKY}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${collapsed ? "Expand" : "Collapse"} ${file.path}`}
          accessibilityState={{ expanded: !collapsed }}
          style={({ pressed }) => [styles.fileHeader, pressed && styles.fileHeaderPressed]}
          onPress={() => onCollapse(foldKey, !collapsed)}
        >
          <FileLabel theme={theme} path={file.path} detail={moved ? `from ${file.oldPath}` : undefined} />
          {comments.length === 0 ? null : (
            <View style={styles.commentCount} accessibilityLabel={`${comments.length} unsent ${comments.length === 1 ? "comment" : "comments"}`}>
              <Icon name="MessageSquare" size={12} color={theme.colors.foregroundMuted} />
              <Text style={styles.viewedLabel}>{comments.length}</Text>
            </View>
          )}
          {visual == null ? null : (
            <Tabs
              theme={theme}
              compact
              value={visual.visual ? "visual" : "text"}
              options={VISUAL_TABS}
              onChange={(value) => onVisual(foldKey, { ...visual, visual: value === "visual" })}
            />
          )}
          <ChangeStats theme={theme} file={file} {...blockCounts(block)} />
          {viewed == null ? null : (
            <Pressable
              accessibilityRole="checkbox"
              accessibilityLabel={`Viewed ${file.path}`}
              aria-checked={viewed}
              hitSlop={6}
              onPress={() => onViewed(block, !viewed)}
              style={({ pressed }) => [styles.viewedToggle, pressed && styles.fileHeaderPressed]}
            >
              <Icon
                name={viewed ? "SquareCheck" : "Square"}
                size={14}
                color={viewed ? theme.colors.statusSuccess : theme.colors.foregroundMuted}
              />
              <Text style={styles.viewedLabel}>Viewed</Text>
            </Pressable>
          )}
        </Pressable>
        {collapsed
          ? null
          : fileNotes(file).map((note) => (
              <Text key={note} style={styles.note}>
                {note}
              </Text>
            ))}
      </Animated.View>
      {collapsed ? null : (
        <View style={styles.body}>
          <ContentTop.Provider value={top + lead}>
            <PinnedHeight.Provider value={lead}>{body()}</PinnedHeight.Provider>
          </ContentTop.Provider>
        </View>
      )}
    </View>
  );

  function body(): ReactNode {
    if (visual?.visual !== true) return textBody();
    if (visual.kind === "markdown") {
      return (
        <MarkdownBody
          block={block}
          text={text}
          theme={theme}
          comments={commentsHere}
          view="diff"
          noteStyle={styles.note}
          fallback={textBody()}
          linkOpener={openExternalLink}
          location={{ path: `${source.root}/${file.path}`, root: source.root }}
          find={null}
        />
      );
    }
    return (
      <MermaidBody
        block={block}
        text={text}
        theme={theme}
        distance={visual.distance}
        onDistance={(distance) => onVisual(foldKey, { ...visual, distance })}
        noteStyle={styles.note}
        fallback={textBody()}
      />
    );
  }

  function textBody(): ReactNode {
    if (onlyWhitespace) return <Text style={styles.note}>Only whitespace changed.</Text>;
    if (file.binary) return <BinaryBody theme={theme} file={file} source={source} noteStyle={styles.note} />;
    if (file.lfs) return <LfsBody theme={theme} file={file} source={source} noteStyle={styles.note} />;
    if (!monaco || text.status === "failed") return nativeBody;
    if (matched == null) return <View style={{ height: estimateHeight(block) }} />;
    return (
      <MonacoFileDiff
        block={matched.block}
        source={source}
        text={matched.text}
        view={view}
        theme={theme}
        palette={palette}
        overflowHost={overflowHost}
        comments={commentsHere}
        reveal={reveal}
        onRevealed={onRevealed}
        changeLimit={limit}
        onShowMore={showMore}
        hidden={hidden}
        fallback={nativeBody}
      />
    );
  }
});

function onCommentedLine(comments: readonly DraftComment[]): (line: DiffLine) => boolean {
  const lines = { old: new Set<number>(), new: new Set<number>() };
  for (const comment of comments) lines[comment.side].add(comment.lineNumber);
  return (line) =>
    (line.oldNumber != null && lines.old.has(line.oldNumber)) || (line.newNumber != null && lines.new.has(line.newNumber));
}

function fileNotes(file: DiffFile): string[] {
  const oldMode = file.header.find((line) => line.startsWith("old mode "))?.slice(9);
  const newMode = file.header.find((line) => line.startsWith("new mode "))?.slice(9);
  const notes: string[] = [];
  if (oldMode != null && newMode != null) notes.push(`Mode changed from ${oldMode} to ${newMode}.`);
  if (file.hunks.length === 0 && !file.binary) {
    if (file.status === "renamed") notes.push("Renamed without content changes.");
    if (file.status === "copied") notes.push("Copied without content changes.");
    if (file.status === "added") notes.push("Empty file added.");
    if (file.status === "deleted") notes.push("Empty file deleted.");
  }
  return notes;
}
