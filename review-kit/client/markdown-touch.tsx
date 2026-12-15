import type { PluginTheme } from "@getpaseo/plugin";
import { type ReactNode, createContext, useContext, useId, useState } from "react";
import {
  Modal,
  Platform,
  Pressable,
  type StyleProp,
  StyleSheet,
  Text,
  TextInput,
  type TextStyle,
  View,
  useWindowDimensions,
} from "react-native";
import { fontSizes } from "./font-sizes";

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

export interface MenuSection {
  readonly title: string;
  readonly items: readonly MenuItem[];
}

export interface Anchor {
  readonly x: number;
  readonly y: number;
  readonly height: number;
}

const MENU_MIN_WIDTH = 220;
const MENU_MARGIN = 8;
const MENU_INDENT = 24;
const MENU_GAP = 4;
const FLIP_ABOVE_SHARE = 0.6;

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
      onChange={({ nativeEvent }) => {
        if (nativeEvent.text !== text) setRevision((current) => current + 1);
      }}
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

/**
 * A popover over the whole screen, under `anchor` (its row, in window coordinates) or above it near
 * the bottom; hidden until the row is measured.
 */
export function TouchMenu({
  theme,
  sections,
  anchor,
  onClose,
}: {
  theme: PluginTheme;
  sections: readonly MenuSection[];
  anchor: Anchor | null;
  onClose(): void;
}) {
  const { colors } = theme;
  const sizes = fontSizes(theme);
  const screen = useWindowDimensions();
  const place =
    anchor == null
      ? { top: 0, left: 0, opacity: 0 }
      : {
          left: Math.max(MENU_MARGIN, Math.min(anchor.x + MENU_INDENT, screen.width - MENU_MIN_WIDTH - MENU_MARGIN)),
          ...(anchor.y + anchor.height > screen.height * FLIP_ABOVE_SHARE
            ? { bottom: screen.height - anchor.y + MENU_GAP }
            : { top: anchor.y + anchor.height + MENU_GAP }),
        };
  return (
    <Modal transparent visible animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
      <Pressable accessibilityLabel="Close menu" style={StyleSheet.absoluteFill} onPress={onClose} />
      <View
        style={{
          position: "absolute",
          ...place,
          minWidth: MENU_MIN_WIDTH,
          maxWidth: screen.width - 2 * MENU_MARGIN,
          paddingVertical: 4,
          borderRadius: 8,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.surface1,
          elevation: 6,
          shadowColor: "#000",
          shadowOpacity: 0.3,
          shadowRadius: 8,
          shadowOffset: { width: 0, height: 2 },
        }}
      >
        {sections.map((section) => (
          <View key={section.title} accessibilityRole="menu">
            <Text
              accessibilityRole="header"
              style={{ paddingHorizontal: 12, paddingTop: 6, paddingBottom: 2, fontSize: Math.round(sizes.sm * 0.9), fontWeight: "600", color: colors.foregroundMuted }}
            >
              {section.title}
            </Text>
            {section.items.map((item, index) => (
              <Pressable
                key={index}
                accessibilityRole="menuitem"
                accessibilityLabel={item.label}
                onPress={item.onPress}
                style={({ pressed }) => ({
                  paddingHorizontal: 12,
                  paddingVertical: 8,
                  backgroundColor: pressed ? colors.surface2 : undefined,
                })}
              >
                <Text style={{ fontSize: sizes.base, color: colors.foreground }} numberOfLines={1}>
                  {item.label}
                </Text>
                {item.detail == null ? null : (
                  <Text style={{ fontSize: sizes.sm, color: colors.foregroundMuted }}>{item.detail}</Text>
                )}
              </Pressable>
            ))}
          </View>
        ))}
      </View>
    </Modal>
  );
}
