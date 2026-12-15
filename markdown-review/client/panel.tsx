import {
  type PluginFilePanelProps,
  useActionHandler,
  useActionScope,
  useFileText,
  useRpc,
} from "@getpaseo/plugin/client";
import { Loading, ScrollView } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";
import { type ScrollView as NativeScrollView, Text, View } from "react-native";
import { Button, FileLabel } from "../kit/client/controls";
import { ErrorBoundary } from "../kit/client/error-boundary";
import type { FileText } from "../kit/client/file-text";
import { fontSizes } from "../kit/client/font-sizes";
import { CentreAboveKeyboard, Reveal, type Scroller, useCentreAboveKeyboard, useReveal } from "../kit/client/keyboard";
import { FindBar, MarkdownFind, useFindState } from "../kit/client/markdown-find";
import { MermaidFrame } from "../kit/client/mermaid-view";
import { hasMouse } from "../kit/client/web";
import { type LinkOpener, MarkdownBody, openExternalLink } from "../kit/client/markdown-view";
import { Toolbar } from "../kit/client/menu";
import { SendComments } from "../kit/client/send-comments";
import { fileComments, useCommentDrafts } from "../kit/client/use-comment-drafts";
import { useReviewState } from "../kit/client/use-review-state";
import { ScrollLock } from "../kit/client/zoomable-image";
import type { FileBlock } from "../kit/shared/blocks";
import { messageOf } from "../kit/shared/errors";
import { UNCOMMITTED_MODE } from "../kit/shared/protocol";
import { linkedDocument } from "../shared/links";
import { documentRpc, readRpc } from "../shared/protocol";

const PAGE_PADDING = 16;
export const PANEL_SCOPE = "markdown-review";
export const HISTORY_SCOPE = "markdown-review.history";

export function MarkdownReviewPanel(props: PluginFilePanelProps) {
  return (
    <ErrorBoundary theme={props.theme}>
      <MermaidFrame>
        <MarkdownReview {...props} />
      </MermaidFrame>
    </ErrorBoundary>
  );
}

function MarkdownReview({ file, theme, workspaceId }: PluginFilePanelProps) {
  const [trail, setTrail] = useState<readonly string[]>([]);
  const [forward, setForward] = useState<readonly string[]>([]);
  const shownPath = trail.at(-1) ?? file.path;
  const locate = useRpc(documentRpc);
  const location = useQuery({ queryKey: ["document", shownPath], queryFn: () => locate({ path: shownPath }) });
  const document = location.data ?? null;
  const text = useDocumentText(file, trail.at(-1) ?? null);
  const review = useReviewState(document?.root ?? null, UNCOMMITTED_MODE, () => {});
  const path = document?.path ?? file.name;
  const allComments = review.state.comments;
  const comments = useMemo(() => allComments.filter(({ filePath }) => filePath === path), [allComments, path]);
  const { draft, actions } = useCommentDrafts({
    comments,
    save: review.saveComment,
    remove: review.deleteComment,
  });
  const block = useMemo(() => documentBlock(path), [path]);
  const commentsHere = useMemo(
    () => fileComments(path, path, comments, draft, actions),
    [path, comments, draft, actions],
  );
  const follow = (next: readonly string[], nextForward: readonly string[]) => {
    actions.cancel();
    offsets.current.set(shownPath, offset.current);
    const nextPath = next.at(-1) ?? file.path;
    // The new document's scroller starts at the top and reports nothing until scrolled.
    offset.current = 0;
    restore.current = offsets.current.get(nextPath) ?? null;
    setTrail(next);
    setForward(nextForward);
  };
  const goBack = () => follow(trail.slice(0, -1), [...forward, shownPath]);
  const goForward = () => follow([...trail, ...forward.slice(-1)], forward.slice(0, -1));
  const linkOpener: LinkOpener = (href) => {
    const linked = document == null ? null : linkedDocument(shownPath, document.root, href);
    return linked == null ? openExternalLink(href) : () => follow([...trail, linked], []);
  };
  const frame = useRef<View>(null);
  const scroll = useRef<NativeScrollView>(null);
  const offset = useRef(0);
  const offsets = useRef(new Map<string, number>());
  const restore = useRef<number | null>(null);
  const scroller = useRef<Scroller>({
    offset: () => offset.current,
    scrollTo: (y, animated) => scroll.current?.scrollTo({ y, animated }),
  });
  const keyboard = useCentreAboveKeyboard(frame, scroller, draft != null);
  const reveal = useReveal(frame, scroller);
  const [find] = useState(() => new MarkdownFind());
  const touchscreen = !hasMouse();
  const panelScope = useActionScope(PANEL_SCOPE);
  const findOpen = useFindState(find).open;
  // Off while typing, where Alt+Arrow moves by word and leaving would drop the text.
  const historyScope = useActionScope(HISTORY_SCOPE, { active: draft == null && !findOpen });
  useActionHandler("find", find.open, { scope: panelScope });
  useActionHandler("back", goBack, { enabled: trail.length > 0, scope: historyScope });
  useActionHandler("forward", goForward, { enabled: forward.length > 0, scope: historyScope });
  const [scrollLocked, setScrollLocked] = useState(false);
  const note = { color: theme.colors.foregroundMuted, fontSize: fontSizes(theme).sm, padding: 16 };

  if (location.error != null) {
    return <Text style={[note, { color: theme.colors.statusDanger }]}>{messageOf(location.error)}</Text>;
  }
  if (document == null) return <Loading />;
  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>
      {comments.length === 0 && trail.length === 0 && forward.length === 0 && !touchscreen ? null : (
        <Toolbar theme={theme}>
          {trail.length === 0 ? null : <Button theme={theme} size="xs" variant="ghost" icon="ArrowLeft" label="Back" onPress={goBack} />}
          {forward.length === 0 ? null : (
            <Button theme={theme} size="xs" variant="ghost" icon="ArrowRight" label="Forward" onPress={goForward} />
          )}
          <FileLabel theme={theme} path={document.path} />
          {touchscreen ? <Button theme={theme} size="xs" variant="ghost" icon="Search" label="Find" onPress={find.open} /> : null}
          {comments.length === 0 ? null : (
            <SendComments
              theme={theme}
              workspaceId={workspaceId}
              comments={comments}
              submit={({ reviewer, message }) =>
                review.submit({ baseRef: "", reviewer, message, commentIds: comments.map(({ id }) => id) })
              }
            />
          )}
        </Toolbar>
      )}
      <View ref={frame} style={{ flex: 1 }}>
        <ScrollView
          key={shownPath}
          ref={scroll}
          style={{ flex: 1 }}
          scrollEnabled={!scrollLocked}
          // Android treats the focused, keyboardless text fields as typing, and would eat the next tap to dismiss them.
          keyboardShouldPersistTaps="handled"
          onScroll={(event) => {
            offset.current = event.nativeEvent.contentOffset.y;
          }}
          onContentSizeChange={(_, height) => {
            const target = restore.current;
            if (target == null || height < target) return;
            restore.current = null;
            offset.current = target;
            scroll.current?.scrollTo({ y: target, animated: false });
          }}
          scrollEventThrottle={16}
          contentContainerStyle={{
            maxWidth: 900,
            width: "100%",
            alignSelf: "center",
            paddingTop: PAGE_PADDING,
            paddingBottom: PAGE_PADDING + keyboard.bottomInset,
          }}
        >
          <ScrollLock.Provider value={setScrollLocked}>
            <CentreAboveKeyboard.Provider value={keyboard.centre}>
              <Reveal.Provider value={reveal}>
                <MarkdownBody
                  block={block}
                  text={text}
                  theme={theme}
                  comments={commentsHere}
                  view="document"
                  noteStyle={note}
                  fallback={null}
                  linkOpener={linkOpener}
                  location={{ path: shownPath, root: document.root }}
                  find={find}
                />
              </Reveal.Provider>
            </CentreAboveKeyboard.Provider>
          </ScrollLock.Provider>
        </ScrollView>
        <FindBar theme={theme} find={find} />
      </View>
    </View>
  );
}

/** The opened file's text, live, or that of the document a link led to. */
function useDocumentText(file: PluginFilePanelProps["file"], linked: string | null): FileText {
  const opened = useFileText(file);
  const read = useRpc(readRpc);
  const followed = useQuery({
    queryKey: ["document-text", linked],
    queryFn: () => read({ path: linked ?? "" }),
    enabled: linked != null,
  });
  return useMemo((): FileText => {
    if (linked == null) {
      if (opened.status === "ready") return { status: "ready", text: opened.text, previous: false };
      return opened.status === "error" ? { status: "failed", error: opened.error.message } : { status: "loading" };
    }
    if (followed.data != null) return { status: "ready", text: followed.data.text, previous: false };
    return followed.error == null ? { status: "loading" } : { status: "failed", error: messageOf(followed.error) };
  }, [linked, opened, followed.data, followed.error]);
}

function documentBlock(path: string): FileBlock {
  return {
    file: {
      index: 0,
      path,
      oldPath: path,
      newPath: path,
      status: "modified",
      oldBlob: null,
      newBlob: null,
      binary: false,
      lfs: false,
      generated: false,
      sizeChange: null,
      header: [],
      hunks: [],
      additions: 0,
      deletions: 0,
    },
    chunks: [],
    later: [],
  };
}
