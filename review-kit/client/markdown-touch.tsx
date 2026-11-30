import type { PluginTheme } from "@getpaseo/plugin";
import { type ReactNode, createContext, useContext, useId, useState } from "react";
import { Platform, Pressable, type StyleProp, Text, TextInput, type TextStyle, View } from "react-native";

// Native Text reports no selection; a text field the user can't change does.
export const SELECTABLE_FIELDS = Platform.OS !== "web";

export interface Link {
  readonly text: string;
  readonly href: string;
}

/** `owner` names which of the row's fields was tapped or selected in. */
export interface Cell {
  readonly index: number;
  readonly text: string;
}

export interface RowTouch {
  tap(owner: string, cell: Cell | null, links: readonly Link[]): void;
  select(owner: string, text: string | null): void;
}

export const RowTouchContext = createContext<RowTouch | null>(null);

export interface MenuItem {
  readonly label: string;
  readonly detail: string | null;
  onPress(): void;
}

/** `text` must spell out exactly what `children` show: selections are read from it. */
export function SelectableText({
  style,
  text,
  cell,
  links,
  children,
}: {
  style: StyleProp<TextStyle>;
  text: string;
  /** The table cell this field is, which a tap comments on alone. */
  cell: Cell | null;
  links: readonly Link[];
  children: ReactNode;
}) {
  const touch = useContext(RowTouchContext);
  const owner = useId();
  // Remounting drops whatever a cut or paste typed into the field.
  const [revision, setRevision] = useState(0);
  if (!SELECTABLE_FIELDS || touch == null) return <Text style={style}>{children}</Text>;
  return (
    <TextInput
      key={revision}
      multiline
      scrollEnabled={false}
      showSoftInputOnFocus={false}
      caretHidden
      autoCorrect={false}
      autoCapitalize="none"
      spellCheck={false}
      underlineColorAndroid="transparent"
      onChange={() => setRevision((current) => current + 1)}
      onSelectionChange={({ nativeEvent: { selection } }) =>
        touch.select(owner, selection.end > selection.start ? text.slice(selection.start, selection.end) : null)
      }
      onPress={() => touch.tap(owner, cell, links)}
      style={[FIELD, style]}
    >
      {children}
    </TextInput>
  );
}

const FIELD = { padding: 0, margin: 0, textAlignVertical: "top", backgroundColor: "transparent" } as const;

export function TouchMenu({ theme, items }: { theme: PluginTheme; items: readonly MenuItem[] }) {
  const { colors } = theme;
  return (
    <View
      style={{
        alignSelf: "flex-start",
        maxWidth: "100%",
        marginTop: 6,
        paddingVertical: 4,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surface1,
      }}
    >
      {items.map((item, index) => (
        <Pressable
          key={index}
          accessibilityRole="button"
          accessibilityLabel={item.label}
          onPress={item.onPress}
          style={({ pressed }) => ({
            paddingHorizontal: 12,
            paddingVertical: 8,
            backgroundColor: pressed ? colors.surface2 : undefined,
          })}
        >
          <Text style={{ fontSize: 14, color: colors.foreground }} numberOfLines={1}>
            {item.label}
          </Text>
          {item.detail == null ? null : (
            <Text style={{ fontSize: 12, color: colors.foregroundMuted }} numberOfLines={1}>
              {item.detail}
            </Text>
          )}
        </Pressable>
      ))}
    </View>
  );
}
