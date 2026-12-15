import type { PluginTheme } from "@getpaseo/plugin";
import { Icon, TextInput } from "@getpaseo/plugin/client/ui";
import { useCallback, useContext, useEffect, useRef, useState } from "react";
import {
  type NativeSyntheticEvent,
  type TextInput as NativeTextInput,
  Text,
  type TextInputKeyPressEventData,
  View,
} from "react-native";
import { type FileBlock, isWholeFile } from "../shared/blocks";
import { type CommentTarget, commentLine, commentTarget, rangeDescription, rangeLabel, suggestible } from "../shared/comments";
import type { DiffFile } from "../shared/diff";
import type { DraftComment } from "../shared/protocol";
import type { SideLine } from "../shared/sides";
import { Button } from "./controls";
import { codeLineHeight, fontSizes, textSize } from "./font-sizes";
import { CentreAboveKeyboard } from "./keyboard";
import { CODE_SURFACE, MONOSPACE, tint } from "./palette";
import { hasMouse } from "./web";

export type CommentDraft =
  | {
      readonly kind: "new";
      readonly filePath: string;
      /** The block it was opened in: sections showing the same file share its lines. */
      readonly blockKey: string;
      readonly lines: readonly SideLine[];
      readonly start: number;
      readonly end: number;
      readonly excerpt: string | null;
    }
  | { readonly kind: "edit"; readonly comment: DraftComment };

export interface FileComments {
  readonly comments: readonly DraftComment[];
  readonly draft: CommentDraft | null;
  /**
   * `extend` widens the open new comment, when it is on the same `lines`, instead of replacing it; `excerpt` is
   * the text in the lines it's about, which a widened comment keeps unless given another.
   */
  compose(lines: readonly SideLine[], start: number, end: number, extend?: boolean, excerpt?: string | null): void;
  edit(comment: DraftComment): void;
  cancel(): void;
  submit(target: CommentTarget, body: string, suggestion: Suggestion | null): void;
  remove(id: string): void;
}

export type Suggestion = NonNullable<DraftComment["suggestion"]>;

export function countByPath(comments: readonly DraftComment[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const { filePath } of comments) counts.set(filePath, (counts.get(filePath) ?? 0) + 1);
  return counts;
}

export type Card = { readonly kind: "saved"; readonly comment: DraftComment } | CommentDraft;

export function cardKey(card: Card): string {
  if (card.kind === "saved") return card.comment.id;
  return card.kind === "edit" ? `edit:${card.comment.id}` : "composer";
}

/** Where a card goes among `lines`; -1 when `lines` lack its line. */
export function cardLine(card: Card, lines: readonly SideLine[]): number {
  // By line, not list: revealing context cuts a new list from the same lines.
  if (card.kind === "new") return lines.indexOf(card.lines[card.end]);
  return commentLine(card.comment, lines);
}

export function draftTarget(file: DiffFile, draft: CommentDraft): CommentTarget | null {
  return draft.kind === "edit" ? draft.comment : commentTarget(file, draft.lines, draft.start, draft.end, draft.excerpt);
}

/** What `draft` covers, if shown in `views`: a new comment belongs to the lines it was opened on. */
export function draftScope(
  file: DiffFile,
  draft: CommentDraft | null,
  views: readonly (readonly SideLine[])[],
): CommentTarget | null {
  if (draft == null || (draft.kind === "new" && !views.some((lines) => lines.includes(draft.lines[draft.end])))) {
    return null;
  }
  return draftTarget(file, draft);
}

export function inScope(target: CommentTarget, line: Pick<SideLine, "oldNumber" | "newNumber">): boolean {
  const number = target.side === "new" ? line.newNumber : line.oldNumber;
  return number != null && number >= target.startLine && number <= target.lineNumber;
}

/** Where an item sits in the run from the first to the last item an open comment covers; null outside it. */
export type ScopeEdge = { readonly first: boolean; readonly last: boolean } | null;

export function scopeEdges<T>(items: readonly T[], covered: (item: T) => boolean): ScopeEdge[] {
  let first = -1;
  let last = -1;
  items.forEach((item, i) => {
    if (!covered(item)) return;
    if (first < 0) first = i;
    last = i;
  });
  return items.map((_, i) => (first < 0 || i < first || i > last ? null : { first: i === first, last: i === last }));
}

export function fileCards(comments: FileComments): Card[] {
  const { draft } = comments;
  const editing = draft?.kind === "edit" ? draft.comment.id : null;
  const cards = comments.comments.flatMap((comment): Card[] => (comment.id === editing ? [] : [{ kind: "saved", comment }]));
  return draft == null ? cards : [...cards, draft];
}

/** Cards whose line the view lacks: in full, unless another section shows the rest of the file. */
export function UnplacedCards({
  theme,
  block,
  cards,
  comments,
}: {
  theme: PluginTheme;
  block: FileBlock;
  cards: readonly Card[];
  comments: FileComments;
}) {
  const whole = isWholeFile(block);
  const shown = cards.filter((card) => whole || card.kind !== "saved");
  const elsewhere = cards.length - shown.length;
  return (
    <>
      {shown.map((card) => (
        <CommentSlot key={cardKey(card)} theme={theme} file={block.file} card={card} comments={comments} />
      ))}
      {elsewhere === 0 ? null : (
        <Text style={{ ...textSize(theme, "sm"), paddingHorizontal: 12, paddingVertical: 6, color: theme.colors.foregroundMuted }}>
          {elsewhere === 1
            ? "1 comment on this file is on a line another section shows."
            : `${elsewhere} comments on this file are on lines other sections show.`}
        </Text>
      )}
    </>
  );
}

export function CommentSlot({
  theme,
  file,
  card,
  comments,
  widenHint = "Long-press another line number to extend",
}: {
  theme: PluginTheme;
  file: DiffFile;
  card: Card;
  comments: FileComments;
  /** How a touchscreen widens a new comment. */
  widenHint?: string;
}) {
  if (card.kind === "saved") {
    const { comment } = card;
    return (
      <CommentCard
        theme={theme}
        comment={comment}
        onEdit={() => comments.edit(comment)}
        onDelete={() => comments.remove(comment.id)}
      />
    );
  }
  const target = draftTarget(file, card);
  if (target == null) return null;
  return (
    <CommentComposer
      theme={theme}
      target={target}
      initialBody={card.kind === "edit" ? card.comment.body : ""}
      initialSuggestion={card.kind === "edit" ? card.comment.suggestion : null}
      widenHint={card.kind === "new" ? widenHint : null}
      onCancel={comments.cancel}
      onSubmit={(body, suggestion) => comments.submit(target, body, suggestion)}
    />
  );
}

function CommentCard({
  theme,
  comment,
  onEdit,
  onDelete,
}: {
  theme: PluginTheme;
  comment: DraftComment;
  onEdit(): void;
  onDelete(): void;
}) {
  return (
    <View style={cardStyle(theme)}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Icon name="MessageSquare" size={12} color={theme.colors.foregroundMuted} />
        <Text style={{ flex: 1, fontSize: fontSizes(theme).sm, color: theme.colors.foregroundMuted }}>
          {rangeDescription(comment)} · Unsent
        </Text>
        <Button theme={theme} size="xs" variant="ghost" label="Edit" onPress={onEdit} />
        <Button theme={theme} size="xs" variant="ghost" label="Delete" onPress={onDelete} />
      </View>
      <Excerpt theme={theme} excerpt={comment.excerpt} />
      {comment.body === "" ? null : (
        <Text style={{ ...textSize(theme, "base"), color: theme.colors.foreground }} selectable>
          {comment.body}
        </Text>
      )}
      {comment.suggestion == null ? null : <SuggestionPreview theme={theme} suggestion={comment.suggestion} />}
    </View>
  );
}

function Excerpt({ theme, excerpt }: { theme: PluginTheme; excerpt: string | null }) {
  if (excerpt == null) return null;
  const { colors } = theme;
  return (
    <Text
      numberOfLines={3}
      style={{ ...textSize(theme, "sm"), color: colors.foregroundMuted, borderLeftWidth: 2, borderLeftColor: colors.accent, paddingLeft: 8 }}
    >
      {excerpt}
    </Text>
  );
}

function SuggestionPreview({ theme, suggestion }: { theme: PluginTheme; suggestion: Suggestion }) {
  const { colors } = theme;
  const code = suggestionCode(theme);
  const rows = (text: string, sign: string, color: string) =>
    (text === "" ? [] : text.split("\n")).map((line, i) => (
      <Text key={`${sign}${i}`} style={{ ...code, color: colors.foreground, backgroundColor: tint(color, 0.15) }}>
        {sign} {line}
      </Text>
    ));
  return (
    <View style={{ gap: 4 }}>
      <Text style={{ fontSize: fontSizes(theme).sm, color: colors.foregroundMuted }}>Suggested change, made when sent</Text>
      <View style={{ borderRadius: 6, borderWidth: 1, borderColor: colors.border, overflow: "hidden" }} dataSet={CODE_SURFACE}>
        {rows(suggestion.original, "-", colors.statusDanger)}
        {rows(suggestion.replacement, "+", colors.statusSuccess)}
      </View>
    </View>
  );
}

function CommentComposer({
  theme,
  target,
  initialBody,
  initialSuggestion,
  widenHint,
  onCancel,
  onSubmit,
}: {
  theme: PluginTheme;
  target: CommentTarget;
  initialBody: string;
  initialSuggestion: Suggestion | null;
  /** Null for a comment that can't be widened. */
  widenHint: string | null;
  onCancel(): void;
  onSubmit(body: string, suggestion: Suggestion | null): void;
}) {
  const [body, setBody] = useState(initialBody);
  const original = suggestible(target);
  const [edit, setEdit] = useState(
    initialSuggestion == null ? null : { of: initialSuggestion.original, replacement: initialSuggestion.replacement },
  );
  // Widening the lines starts the replacement over from them, rather than replacing more with less.
  const suggestion =
    original == null || edit == null ? null : { original, replacement: edit.of === original ? edit.replacement : original };
  const setReplacement = (replacement: string | null) =>
    setEdit(replacement == null || original == null ? null : { of: original, replacement });
  const changed = body.trim() !== "" || suggestion != null;
  const submit = (): void => {
    if (changed) onSubmit(body.trim(), suggestion);
  };
  const submitOnModEnter = (event: NativeSyntheticEvent<TextInputKeyPressEventData>): void => {
    const pressed: { key: string; ctrlKey?: boolean; metaKey?: boolean } = event.nativeEvent;
    if (pressed.key !== "Enter" || !(pressed.ctrlKey === true || pressed.metaKey === true)) return;
    event.preventDefault();
    submit();
  };
  const card = useRef<View>(null);
  const centre = useContext(CentreAboveKeyboard);
  useEffect(
    () => (card.current == null ? undefined : centre(card.current)),
    [centre, target.side, target.lineNumber],
  );
  const bodyFocus = useFocusOnceLaidOut(initialSuggestion == null);
  const replacementFocus = useFocusOnceLaidOut(true);
  const editingReplacement = useRef(false);
  editingReplacement.current = suggestion != null;
  const { refocus: refocusBody } = bodyFocus;
  const { refocus: refocusReplacement } = replacementFocus;
  // Widening by tapping the document focuses what was tapped; writing carries on here.
  useEffect(
    () => (editingReplacement.current ? refocusReplacement() : refocusBody()),
    [refocusBody, refocusReplacement, target.side, target.startLine, target.lineNumber],
  );
  return (
    <View ref={card} style={cardStyle(theme)}>
      <Text style={{ fontSize: fontSizes(theme).sm, color: theme.colors.foregroundMuted }}>
        {rangeDescription(target)}
        {widenHint != null && !hasMouse() ? ` · ${widenHint}` : ""}
      </Text>
      <Excerpt theme={theme} excerpt={target.excerpt} />
      <TextInput
        ref={bodyFocus.ref}
        onLayout={bodyFocus.onLayout}
        accessibilityLabel={`Comment on ${rangeLabel(target).toLowerCase()}`}
        multiline
        autoCorrect
        value={body}
        onChangeText={setBody}
        onKeyPress={submitOnModEnter}
        placeholder={suggestion == null ? "Leave a comment for the agent" : "Note for yourself (optional)"}
        placeholderTextColor={theme.colors.foregroundMuted}
        style={inputStyle(theme, 64)}
      />
      {suggestion == null ? null : (
        <View style={{ gap: 4 }}>
          <Text style={{ fontSize: fontSizes(theme).sm, color: theme.colors.foregroundMuted }}>
            Replacement, made on send without the agent; empty deletes the lines
          </Text>
          <View dataSet={CODE_SURFACE}>
            <TextInput
              ref={replacementFocus.ref}
              onLayout={replacementFocus.onLayout}
              accessibilityLabel="Suggested replacement"
              multiline
              value={suggestion.replacement}
              onChangeText={setReplacement}
              onKeyPress={submitOnModEnter}
              autoCapitalize="none"
              autoCorrect={false}
              spellCheck={false}
              style={{ ...inputStyle(theme, 0), ...suggestionCode(theme) }}
            />
          </View>
        </View>
      )}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        {original == null ? null : suggestion == null ? (
          <Button theme={theme} size="xs" variant="ghost" icon="FilePen" label="Edit selected lines" onPress={() => setReplacement(original)} />
        ) : (
          <Button theme={theme} size="xs" variant="ghost" label="Remove suggestion" onPress={() => setReplacement(null)} />
        )}
        <View style={{ flex: 1 }} />
        <Button theme={theme} size="xs" variant="ghost" label="Cancel" onPress={onCancel} />
        <Button
          theme={theme}
          size="xs"
          variant="default"
          label={initialBody === "" && initialSuggestion == null ? "Add comment" : "Save"}
          disabled={!changed}
          onPress={submit}
        />
      </View>
    </View>
  );
}

function useFocusOnceLaidOut(enabled: boolean): {
  ref: (node: NativeTextInput | null) => void;
  onLayout: () => void;
  refocus: () => void;
} {
  const input = useRef<NativeTextInput | null>(null);
  const awaitingLayout = useRef(false);
  const ref = useCallback((node: NativeTextInput | null) => {
    input.current = node;
    awaitingLayout.current = node != null;
  }, []);
  // Not autoFocus: focused before it's laid out, an input sends Android's ScrollView to the top.
  const onLayout = (): void => {
    if (!awaitingLayout.current) return;
    awaitingLayout.current = false;
    if (enabled) input.current?.focus();
  };
  const refocus = useCallback(() => {
    if (enabled && !awaitingLayout.current) input.current?.focus();
  }, [enabled]);
  return { ref, onLayout, refocus };
}

function suggestionCode(theme: PluginTheme) {
  const { code } = fontSizes(theme);
  return { fontFamily: MONOSPACE, fontSize: code, lineHeight: codeLineHeight(code) } as const;
}

function inputStyle(theme: PluginTheme, minHeight: number) {
  return {
    minHeight,
    padding: 8,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface0,
    color: theme.colors.foreground,
    ...textSize(theme, "base"),
    textAlignVertical: "top",
  } as const;
}

function cardStyle(theme: PluginTheme) {
  return {
    gap: 8,
    marginVertical: 4,
    marginHorizontal: 8,
    padding: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
  } as const;
}
