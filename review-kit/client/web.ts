import { Platform } from "react-native";

interface DomSelection {
  readonly isCollapsed: boolean;
  readonly anchorNode: unknown;
  readonly focusNode: unknown;
  toString(): string;
}

// The plugins typecheck without the DOM library.
declare const window: {
  matchMedia?(query: string): { matches: boolean };
  getSelection?(): DomSelection | null;
};

declare const document: {
  getElementById(id: string): unknown;
  createElement(tag: "style"): { id: string; textContent: string };
  head: { appendChild(node: unknown): void };
};

const LINK_STYLE_ID = "review-kit-link-style";

/** Marks a link to underline on hover, as Paseo's own markdown does; backed by `installLinkStyle`. */
export const HOVER_LINK = { reviewlink: "" } as const;

/** Idempotent; web only. */
export function installLinkStyle(): void {
  if (Platform.OS !== "web" || document.getElementById(LINK_STYLE_ID) != null) return;
  const style = document.createElement("style");
  style.id = LINK_STYLE_ID;
  style.textContent = "[data-reviewlink]:hover { text-decoration: underline; cursor: pointer; }";
  document.head.appendChild(style);
}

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
