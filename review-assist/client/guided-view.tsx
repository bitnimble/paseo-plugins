import type { PluginTheme } from "@getpaseo/plugin";
import { Icon, Loading } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { countByPath } from "../kit/client/comments";
import { Button, Notice } from "../kit/client/controls";
import { fontSizes, textSize } from "../kit/client/font-sizes";
import type { CommentStore } from "../kit/client/use-comment-drafts";
import { type FileBlock, blockCounts, blockFingerprint } from "../kit/shared/blocks";
import type { ParsedDiff } from "../kit/shared/diff";
import type { ViewedMark } from "../kit/shared/protocol";
import { viewedMarkKey } from "../kit/shared/review-state";
import { guideBlocks } from "../shared/guide";
import type { GuideRecord } from "../shared/protocol";
import type { ViewOptions } from "../shared/settings";
import { treeOrder } from "../shared/tree";
import type { FileViewing, FoldCommand, RestorePoint, ScrollTarget } from "./diff-list";
import { type ReviewLine, blockFor } from "./line-changes";
import { reviewMonaco } from "./monaco/review-monaco";
import { FileList, Filtered, UnlessFolded, useCurrentBlock } from "./panes";
import { ReviewSplit } from "./review-split";
import {
  SCROLL_PERSIST_MS,
  type ScrollAnchor,
  sectionScrollKey,
  useDebouncedCallback,
  useRestoreGate,
} from "./scroll-anchor";
import type { GuideState, LiveDiff } from "./use-review";

interface GuidedViewProps {
  readonly theme: PluginTheme;
  /** Too narrow for the side pane: it opens over the diff as a drawer. */
  readonly narrow: boolean;
  readonly paneShown: boolean;
  readonly onCloseDrawer: () => void;
  readonly view: ViewOptions;
  readonly onResizePane: (width: number) => void;
  readonly fold: FoldCommand | null;
  readonly live: LiveDiff;
  readonly guide: GuideState | null;
  readonly guideError: string | null;
  readonly generate: () => void;
  readonly cancelGeneration: () => void;
  readonly section: number;
  readonly onSection: (index: number) => void;
  readonly scroll?: ScrollAnchor;
  readonly sectionScrolls?: Readonly<Record<string, ScrollAnchor>>;
  readonly onScroll: (anchor: ScrollAnchor) => void;
  readonly stateLoaded: boolean;
  readonly viewedMarks: readonly ViewedMark[];
  readonly setViewed: (marks: readonly ViewedMark[], viewed: boolean) => void;
  readonly comments: CommentStore;
  readonly openAgent?: (agentId: string) => void;
}

export function GuidedView({
  theme,
  narrow,
  paneShown,
  onCloseDrawer,
  view,
  onResizePane,
  fold,
  live,
  guide,
  guideError,
  generate,
  cancelGeneration,
  section,
  onSection,
  scroll,
  sectionScrolls,
  onScroll,
  stateLoaded,
  viewedMarks,
  setViewed,
  comments,
  openAgent,
}: GuidedViewProps) {
  if (guide == null) return guideError == null ? <Loading /> : <Message theme={theme}>{guideError}</Message>;
  const { job, record, diff } = guide;
  const agentButton = (agentId: string | null) =>
    agentId == null || openAgent == null ? null : (
      <Button theme={theme} size="xs" label="Open agent" icon="Bot" onPress={() => openAgent(agentId)} />
    );
  const stale = record != null && live.status === "ready" && live.hash !== record.diffHash;

  const notices = (
    <>
      {job?.status === "running" ? (
        <Notice
          theme={theme}
          tone="progress"
          actions={
            <>
              {agentButton(job.agentId)}
              <Button theme={theme} size="xs" variant="ghost" label="Cancel" icon="X" onPress={cancelGeneration} />
            </>
          }
        >
          Analysing changes…
        </Notice>
      ) : null}
      {job?.status === "failed" ? (
        <Notice
          theme={theme}
          tone="danger"
          actions={
            <>
              {agentButton(job.agentId)}
              <Button theme={theme} size="xs" label="Try again" icon="RefreshCw" onPress={generate} />
            </>
          }
        >
          {job.error}
        </Notice>
      ) : null}
      {stale && job?.status !== "running" ? (
        <Notice
          theme={theme}
          tone="warning"
          actions={
            <Button theme={theme} size="xs" label="Regenerate" icon="RefreshCw" onPress={generate} />
          }
        >
          The diff changed after this review was generated. The sections still show the diff they were made from.
        </Notice>
      ) : null}
    </>
  );

  if (record == null || diff == null) {
    const empty = live.status === "ready" && live.diff.files.length === 0;
    return (
      <View style={{ flex: 1 }}>
        {notices}
        {job == null ? (
          <View style={{ padding: narrow ? 16 : 24, gap: 12, maxWidth: 560 }}>
            <Text style={{ color: theme.colors.foreground, ...textSize(theme, "base"), fontWeight: "600" }}>
              Guided review
            </Text>
            <Text style={{ color: theme.colors.foregroundMuted, ...textSize(theme, "base") }}>
              An agent splits the diff into sections by intent and layer, ordered so each builds on the last.
              It only picks line ranges, so every line you review is the real diff, and the sections add up to
              exactly the full diff.
            </Text>
            <View style={{ flexDirection: "row" }}>
              <Button
                theme={theme}
                variant="default"
                label={empty ? "No changes to review" : "Generate guided review"}
                icon="Sparkles"
                disabled={live.status !== "ready" || empty}
                onPress={generate}
              />
            </View>
          </View>
        ) : null}
      </View>
    );
  }

  return (
    <View style={{ flex: 1 }}>
      {notices}
      <Sections
        theme={theme}
        narrow={narrow}
        paneShown={paneShown}
        onCloseDrawer={onCloseDrawer}
        view={view}
        onResizePane={onResizePane}
        fold={fold}
        record={record}
        diff={diff}
        selected={section}
        onSelect={onSection}
        scroll={scroll}
        sectionScrolls={sectionScrolls}
        onScroll={onScroll}
        stateLoaded={stateLoaded}
        viewedMarks={viewedMarks}
        setViewed={setViewed}
        comments={comments}
      />
    </View>
  );
}

function Sections({
  theme,
  narrow,
  paneShown,
  onCloseDrawer,
  view,
  onResizePane,
  fold,
  record,
  diff,
  selected,
  onSelect,
  scroll: lastScroll,
  sectionScrolls,
  onScroll,
  stateLoaded,
  viewedMarks,
  setViewed,
  comments,
}: {
  theme: PluginTheme;
  narrow: boolean;
  paneShown: boolean;
  onCloseDrawer(): void;
  view: ViewOptions;
  onResizePane(width: number): void;
  fold: FoldCommand | null;
  record: GuideRecord;
  diff: ParsedDiff;
  selected: number;
  onSelect(index: number): void;
  scroll?: ScrollAnchor;
  sectionScrolls?: Readonly<Record<string, ScrollAnchor>>;
  onScroll(anchor: ScrollAnchor): void;
  stateLoaded: boolean;
  viewedMarks: readonly ViewedMark[];
  setViewed(marks: readonly ViewedMark[], viewed: boolean): void;
  comments: CommentStore;
}) {
  const [target, setTarget] = useState<ScrollTarget | null>(null);
  const [topSection, setTopSection] = useState(0);
  const [foldedSections, setFoldedSections] = useState<ReadonlySet<string>>(new Set());
  const continuous = view.sections === "continuous";
  const blocksBySection = useMemo(() => {
    const sections = guideBlocks(diff, record.sections);
    return view.fileList === "tree"
      ? sections.map((blocks) => treeOrder(blocks, (block) => block.file.path))
      : sections;
  }, [record.sections, diff, view.fileList]);
  const allBlocks = useMemo(() => blocksBySection.flat(), [blocksBySection]);
  const sectionOfBlock = useMemo(
    () => blocksBySection.flatMap((blocks, sectionIndex) => blocks.map(() => sectionIndex)),
    [blocksBySection],
  );
  const count = record.sections.length;
  const index = Math.min(selected, count - 1);
  const section = record.sections[index];
  const blocks = blocksBySection[index];
  const listKey = continuous ? record.createdAt : `${record.createdAt}:${section.id}`;
  const guideScroll = lastScroll?.guide == null || lastScroll.guide === record.createdAt ? lastScroll : undefined;
  const scroll = continuous ? guideScroll : (sectionScrolls?.[sectionScrollKey(record.createdAt, index)] ?? guideScroll);
  // Keyed like the DiffList, so each remount restores afresh.
  const gate = useRestoreGate(listKey);
  const persist = useDebouncedCallback(onScroll, SCROLL_PERSIST_MS, record.createdAt, (anchor) => anchor.section);
  const listBlocks = continuous ? allBlocks : blocks;
  const top = useCurrentBlock(listKey, listBlocks);
  const sectionAt = (blockIndex: number): number => (continuous ? sectionOfBlock[blockIndex] : index);
  const anchored =
    scroll == null
      ? -1
      : listBlocks.findIndex((block, i) => block.file.path === scroll.path && sectionAt(i) === scroll.section);
  const sectionStart = continuous ? sectionOfBlock.indexOf(index) : -1;
  // Paging since the anchor was saved moves the selected section, not the anchor.
  const restore: RestorePoint | undefined =
    anchored >= 0 && sectionAt(anchored) === index
      ? { block: anchored, within: scroll?.within ?? 0 }
      : sectionStart >= 0
        ? { block: sectionStart, within: 0 }
        : undefined;
  const fingerprints = useMemo(
    () => new Map(allBlocks.map((block) => [block, blockFingerprint(block)])),
    [allBlocks],
  );
  const marks = useMemo(() => new Set(viewedMarks.map(viewedMarkKey)), [viewedMarks]);
  const source = useMemo(
    () => ({ root: record.root, tree: record.tree, base: record.base.sha }),
    [record.root, record.tree, record.base.sha],
  );
  const markOf = (block: FileBlock): ViewedMark => ({
    path: block.file.path,
    fingerprint: fingerprints.get(block) ?? blockFingerprint(block),
  });
  const isViewed = (block: FileBlock) => marks.has(viewedMarkKey(markOf(block)));
  const setBlocksViewed = (files: readonly FileBlock[], value: boolean) => setViewed(files.map(markOf), value);
  const sectionViewed = blocksBySection.map((files) => files.every(isViewed));
  const hasNext = index < count - 1;
  const viewed: FileViewing = { isViewed, setViewed: (block, value) => setBlocksViewed([block], value) };
  const commentCounts = countByPath(comments.comments);

  const go = (next: number, blockIndex?: number, line?: ScrollTarget["line"]) => {
    onSelect(next);
    onCloseDrawer();
    if (!continuous) {
      setTarget(blockIndex == null ? null : { blockIndex, line, nonce: Date.now() });
      return;
    }
    const first = sectionOfBlock.indexOf(next);
    setTarget(first < 0 ? null : { blockIndex: first + (blockIndex ?? 0), line, nonce: Date.now() });
  };
  const jump = useRef((_target: ReviewLine): void => undefined);
  jump.current = (target) => {
    const at = blockFor(blocksBySection, target, continuous ? topSection : index);
    if (at != null) go(at.section, at.block, { side: target.side, line: target.line });
  };
  useEffect(() => reviewMonaco.handleJumps(source.root, (target) => jump.current(target)), [source.root]);

  const inset = narrow ? 12 : 16;
  // Ids are positions: a regenerated guide's sections are not the ones folded.
  const foldKey = (id: string): string => `${record.createdAt}:${id}`;
  const isFolded = (id: string): boolean => foldedSections.has(foldKey(id));
  const toggleSectionFolded = (id: string): void =>
    setFoldedSections((folded) => {
      const next = new Set(folded);
      if (!next.delete(foldKey(id))) next.add(foldKey(id));
      return next;
    });
  const toggleSectionViewed = (sectionIndex: number) =>
    setBlocksViewed(blocksBySection[sectionIndex], !sectionViewed[sectionIndex]);
  const markSectionViewed = (sectionIndex: number) => {
    if (!sectionViewed[sectionIndex]) setBlocksViewed(blocksBySection[sectionIndex], true);
  };
  const headingFor = (sectionIndex: number) => (
    <SectionHeading
      theme={theme}
      inset={inset}
      section={record.sections[sectionIndex]}
      index={sectionIndex}
      count={count}
      files={blocksBySection[sectionIndex].length}
      viewed={sectionViewed[sectionIndex]}
      onPrevious={sectionIndex === 0 ? null : () => go(sectionIndex - 1)}
      onNext={sectionIndex === count - 1 ? null : () => go(sectionIndex + 1)}
    />
  );
  const trailingFor = (sectionIndex: number) => (
    <View
      style={{
        flexDirection: "row",
        justifyContent: "center",
        padding: inset,
        borderTopWidth: 1,
        borderTopColor: theme.colors.border,
      }}
    >
      <Button
        theme={theme}
        variant="default"
        icon="Check"
        label="Mark section viewed"
        disabled={sectionViewed[sectionIndex]}
        onPress={() => markSectionViewed(sectionIndex)}
      />
    </View>
  );
  const highlighted = continuous ? topSection : index;

  const markCurrentViewed = () => {
    markSectionViewed(index);
    if (hasNext) go(index + 1);
  };
  const footer = (
    <View
      style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", gap: 8, padding: inset }}
    >
      <Button theme={theme} label="Previous" icon="ChevronLeft" disabled={index === 0} onPress={() => go(index - 1)} />
      {blocks.length === 0 ? null : (
        <Button
          theme={theme}
          variant="default"
          icon="Check"
          label="Mark section viewed"
          disabled={sectionViewed[index]}
          onPress={markCurrentViewed}
        />
      )}
      <Button theme={theme} label="Next" icon="ChevronRight" disabled={!hasNext} onPress={() => go(index + 1)} />
    </View>
  );

  return (
    <ReviewSplit
      theme={theme}
      narrow={narrow}
      paneShown={paneShown}
      onCloseDrawer={onCloseDrawer}
      view={view}
      onResizePane={onResizePane}
      paneHeading={`${sectionViewed.filter(Boolean).length} of ${count} sections viewed`}
      pane={record.sections.map((item, sectionIndex) => (
        <Filtered key={item.id} paths={blocksBySection[sectionIndex].map((block) => block.file.path)}>
          <View style={{ paddingBottom: 6 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: sectionIndex === highlighted }}
              onPress={() => go(sectionIndex)}
              style={({ pressed }) => ({
                flexDirection: "row",
                alignItems: "flex-start",
                gap: 8,
                paddingHorizontal: 12,
                paddingVertical: 7,
                backgroundColor:
                  sectionIndex === highlighted ? theme.colors.surface2 : pressed ? theme.colors.surface1 : "transparent",
              })}
            >
              <Pressable
                accessibilityRole="checkbox"
                accessibilityLabel={`Viewed section ${item.title}`}
                aria-checked={sectionViewed[sectionIndex]}
                onPress={() => toggleSectionViewed(sectionIndex)}
                style={{ padding: 6, margin: -6, marginTop: -3 }}
              >
                <Icon
                  name={sectionViewed[sectionIndex] ? "CircleCheck" : "Circle"}
                  size={14}
                  color={sectionViewed[sectionIndex] ? theme.colors.statusSuccess : theme.colors.foregroundMuted}
                />
              </Pressable>
              <Text
                style={{ flex: 1, ...textSize(theme, "base"), color: theme.colors.foreground, fontWeight: "600" }}
                numberOfLines={2}
              >
                {sectionIndex + 1}. {item.title}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${isFolded(item.id) ? "Expand" : "Collapse"} section ${item.title}`}
                accessibilityState={{ expanded: !isFolded(item.id) }}
                onPress={() => toggleSectionFolded(item.id)}
                style={{ padding: 6, margin: -6, marginTop: -3 }}
              >
                <Icon
                  name={isFolded(item.id) ? "ChevronRight" : "ChevronDown"}
                  size={14}
                  color={theme.colors.foregroundMuted}
                />
              </Pressable>
            </Pressable>
            <UnlessFolded folded={isFolded(item.id)}>
              <FileList
                theme={theme}
                layout={view.fileList}
                indent={22}
                entries={blocksBySection[sectionIndex].map((block, blockIndex) => ({
                  file: block.file,
                  ...blockCounts(block),
                  viewed: isViewed(block),
                  comments: commentCounts.get(block.file.path),
                  current: block === top.current,
                  onPress: () => go(sectionIndex, blockIndex),
                }))}
              />
            </UnlessFolded>
          </View>
        </Filtered>
      ))}
      source={source}
      target={target}
      fold={fold}
      viewed={viewed}
      comments={comments}
      listKey={listKey}
      blocks={listBlocks}
      cappedBySection={!continuous}
      restore={restore}
      restoreReady={stateLoaded && allBlocks.length > 0}
      onRestored={gate.markRestored}
      onTopBlock={(blockIndex, within) => {
        setTopSection(sectionAt(blockIndex));
        top.onTop(listBlocks[blockIndex]);
        if (gate.hasRestored()) {
          persist({ guide: record.createdAt, section: sectionAt(blockIndex), path: listBlocks[blockIndex].file.path, within });
        }
      }}
      {...(continuous
        ? {
            heading: (blockIndex: number) =>
              sectionOfBlock[blockIndex] === sectionOfBlock[blockIndex - 1] ? null : headingFor(sectionOfBlock[blockIndex]),
            trailing: (blockIndex: number) =>
              sectionOfBlock[blockIndex] === sectionOfBlock[blockIndex + 1] ? null : trailingFor(sectionOfBlock[blockIndex]),
          }
        : { header: headingFor(index), footer })}
    />
  );
}

function SectionHeading({
  theme,
  inset,
  section,
  index,
  count,
  files,
  viewed,
  onPrevious,
  onNext,
}: {
  theme: PluginTheme;
  inset: number;
  section: GuideRecord["sections"][number];
  index: number;
  count: number;
  files: number;
  viewed: boolean;
  onPrevious: (() => void) | null;
  onNext: (() => void) | null;
}) {
  return (
    <View style={{ gap: 6, padding: inset, borderBottomWidth: 1, borderBottomColor: theme.colors.border }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: fontSizes(theme).sm }}>
          Section {index + 1} of {count} · {files} {files === 1 ? "file" : "files"}
          {viewed ? " · Viewed" : ""}
        </Text>
        <View style={{ flexDirection: "row", gap: 8 }}>
          <Button
            theme={theme}
            size="xs"
            label="Previous"
            icon="ChevronLeft"
            disabled={onPrevious == null}
            onPress={() => onPrevious?.()}
          />
          <Button theme={theme} size="xs" label="Next" icon="ChevronRight" disabled={onNext == null} onPress={() => onNext?.()} />
        </View>
      </View>
      <Text style={{ color: theme.colors.foreground, ...textSize(theme, "base"), fontWeight: "600" }}>
        {section.title}
      </Text>
      {section.description === "" ? null : (
        <Text style={{ color: theme.colors.foreground, ...textSize(theme, "base") }}>{section.description}</Text>
      )}
    </View>
  );
}

function Message({ theme, children }: { theme: PluginTheme; children: string }) {
  return (
    <View style={{ flex: 1, padding: 24 }}>
      <Text style={{ color: theme.colors.foregroundMuted }}>{children}</Text>
    </View>
  );
}
