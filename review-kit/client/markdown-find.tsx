import type { PluginTheme } from "@getpaseo/plugin";
import { Icon, TextInput } from "@getpaseo/plugin/client/ui";
import { type RefObject, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { type TextInput as NativeTextInput, Pressable, StyleSheet, Text, View } from "react-native";
import { tint } from "./palette";
import { findShortcuts } from "./web";

export interface FindState {
  readonly open: boolean;
  readonly query: string;
  /** Of the current match, among `count`. */
  readonly index: number;
  readonly count: number;
  /** Bumped by each request to focus the find field. */
  readonly focus: number;
  /** Bumped by each step to another match, which scrolls to it; not by the document changing under it. */
  readonly moves: number;
}

const CLOSED: FindState = { open: false, query: "", index: 0, count: 0, focus: 0, moves: 0 };

/** Find in a markdown document: the bar and the document it searches share one. */
export class MarkdownFind {
  private state = CLOSED;
  private readonly listeners = new Set<() => void>();

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  readonly snapshot = (): FindState => this.state;
  readonly open = (): void => this.update({ open: true, focus: this.state.focus + 1 });
  readonly close = (): void => this.update({ open: false });
  readonly setQuery = (query: string): void => this.update({ query, index: 0, moves: this.state.moves + 1 });
  readonly next = (): void => this.step(1);
  readonly previous = (): void => this.step(-1);
  readonly setCount = (count: number): void => {
    if (count !== this.state.count) this.update({ count, index: Math.min(this.state.index, Math.max(0, count - 1)) });
  };

  private step(by: number): void {
    const { count, index } = this.state;
    if (count > 0) this.update({ index: (index + by + count) % count, moves: this.state.moves + 1 });
  }

  private update(change: Partial<FindState>): void {
    this.state = { ...this.state, ...change };
    for (const listener of this.listeners) listener();
  }
}

export function useFindState(find: MarkdownFind | null): FindState {
  return useSyncExternalStore(find?.subscribe ?? subscribeNever, find?.snapshot ?? closed);
}

/** Ctrl+F, or Cmd+F on a Mac, opens `find` while `root` is the panel last pressed or focused in; web only. */
export function useFindShortcut(root: RefObject<unknown>, find: MarkdownFind): void {
  useEffect(() => findShortcuts.register(() => root.current, find.open), [root, find]);
}

export function FindBar({ theme, find }: { theme: PluginTheme; find: MarkdownFind }) {
  const state = useFindState(find);
  const styles = useMemo(() => createStyles(theme), [theme]);
  const input = useRef<NativeTextInput>(null);
  useEffect(() => {
    if (state.open) input.current?.focus();
  }, [state.open, state.focus]);
  if (!state.open) return null;
  const status = state.query === "" ? "" : state.count === 0 ? "No results" : `${state.index + 1} of ${state.count}`;
  const button = (label: string, icon: string, onPress: () => void, disabled = false) => (
    <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled} onPress={onPress} style={styles.button}>
      <Icon name={icon} size={14} color={disabled ? tint(theme.colors.foregroundMuted, 0.4) : theme.colors.foregroundMuted} />
    </Pressable>
  );
  return (
    <View style={styles.bar}>
      <View style={styles.field}>
        <TextInput
          ref={input}
          value={state.query}
          onChangeText={find.setQuery}
          onSubmitEditing={find.next}
          onKeyPress={({ nativeEvent }) => {
            if (nativeEvent.key === "Escape") find.close();
            else if (nativeEvent.key === "Enter" && "shiftKey" in nativeEvent && nativeEvent.shiftKey === true) find.previous();
          }}
          // React Native Web blurs a single-line field on Enter without it.
          blurOnSubmit={false}
          selectTextOnFocus
          autoCapitalize="none"
          autoCorrect={false}
          accessibilityLabel="Find in document"
          placeholder="Find"
          placeholderTextColor={theme.colors.foregroundMuted}
          style={styles.input}
        />
        <Text style={styles.status}>{status}</Text>
      </View>
      {button("Previous match", "ArrowUp", find.previous, state.count === 0)}
      {button("Next match", "ArrowDown", find.next, state.count === 0)}
      {button("Close find", "X", find.close)}
    </View>
  );
}

function subscribeNever(): () => void {
  return () => undefined;
}

function closed(): FindState {
  return CLOSED;
}

function createStyles(theme: PluginTheme) {
  const { colors } = theme;
  return StyleSheet.create({
    bar: {
      position: "absolute",
      top: 8,
      right: 12,
      zIndex: 10,
      maxWidth: "100%",
      flexDirection: "row",
      alignItems: "center",
      gap: 2,
      padding: 4,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface1,
    },
    field: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingHorizontal: 8,
      borderRadius: 6,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface0,
    },
    input: { width: 180, minWidth: 0, paddingVertical: 4, fontSize: 13, color: colors.foreground },
    status: { fontSize: 12, color: colors.foregroundMuted },
    button: { width: 26, height: 26, alignItems: "center", justifyContent: "center", borderRadius: 6 },
  });
}
