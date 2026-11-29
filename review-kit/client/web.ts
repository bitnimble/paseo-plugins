import { Platform } from "react-native";

interface DomSelection {
  readonly isCollapsed: boolean;
  readonly anchorNode: unknown;
  readonly focusNode: unknown;
  toString(): string;
}

// The plugins typecheck without the DOM library.
declare const window: { matchMedia?(query: string): { matches: boolean }; getSelection?(): DomSelection | null };

export function hasMouse(): boolean {
  return Platform.OS === "web" && window.matchMedia?.("(hover: hover) and (pointer: fine)").matches === true;
}

/** The text selected inside `element`, whitespace collapsed; null when none is, or off the web. */
export function selectedTextIn(element: unknown): string | null {
  if (Platform.OS !== "web" || !isDomNode(element)) return null;
  const selection = window.getSelection?.();
  if (selection == null || selection.isCollapsed) return null;
  if (!element.contains(selection.anchorNode) || !element.contains(selection.focusNode)) return null;
  const text = selection.toString().replace(/\s+/g, " ").trim();
  return text === "" ? null : text;
}

function isDomNode(value: unknown): value is { contains(other: unknown): boolean } {
  return typeof value === "object" && value != null && "contains" in value && typeof value.contains === "function";
}
