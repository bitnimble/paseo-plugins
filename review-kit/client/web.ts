import { Platform } from "react-native";

interface DomSelection {
  readonly isCollapsed: boolean;
  readonly anchorNode: unknown;
  readonly focusNode: unknown;
  toString(): string;
}

interface DomEvent {
  readonly target: unknown;
  readonly key?: string;
  readonly ctrlKey?: boolean;
  readonly metaKey?: boolean;
  readonly shiftKey?: boolean;
  readonly altKey?: boolean;
  preventDefault(): void;
  stopPropagation(): void;
}

// The plugins typecheck without the DOM library.
declare const window: {
  matchMedia?(query: string): { matches: boolean };
  getSelection?(): DomSelection | null;
  addEventListener(type: string, listener: (event: DomEvent) => void, capture: boolean): void;
  removeEventListener(type: string, listener: (event: DomEvent) => void, capture: boolean): void;
  navigator?: { platform?: string };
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

/** Routes the find shortcut to the registered panel last pressed or focused in. */
class FindShortcuts {
  private readonly targets = new Map<() => unknown, () => void>();
  private engaged: (() => unknown) | null = null;

  register(root: () => unknown, open: () => void): () => void {
    if (Platform.OS !== "web") return () => undefined;
    if (this.targets.size === 0) this.listen(true);
    this.targets.set(root, open);
    // Just opened, so it's the one in front.
    this.engaged = root;
    return () => {
      this.targets.delete(root);
      if (this.engaged === root) this.engaged = null;
      if (this.targets.size === 0) this.listen(false);
    };
  }

  private listen(on: boolean): void {
    const toggle = on ? window.addEventListener.bind(window) : window.removeEventListener.bind(window);
    toggle("pointerdown", this.engage, true);
    toggle("focusin", this.engage, true);
    // Capturing on the window runs before Paseo's own find, which listens on the document.
    toggle("keydown", this.keydown, true);
  }

  private readonly engage = (event: DomEvent): void => {
    this.engaged = [...this.targets.keys()].find((root) => containsNode(root(), event.target)) ?? null;
  };

  private readonly keydown = (event: DomEvent): void => {
    const open = this.engaged == null ? null : this.targets.get(this.engaged);
    if (open == null || !isFindShortcut(event) || !isShown(this.engaged?.())) return;
    event.preventDefault();
    event.stopPropagation();
    open();
  };
}

export const findShortcuts = new FindShortcuts();

function isFindShortcut(event: DomEvent): boolean {
  // Ctrl+F on a Mac moves the caret, so there it's Cmd+F alone.
  const mac = /mac/i.test(window.navigator?.platform ?? "");
  const primary = mac ? event.metaKey === true && event.ctrlKey !== true : event.ctrlKey === true && event.metaKey !== true;
  return primary && event.shiftKey !== true && event.altKey !== true && event.key?.toLowerCase() === "f";
}

function containsNode(root: unknown, node: unknown): boolean {
  return isDomNode(root) && root.contains(node);
}

function isShown(root: unknown): boolean {
  return isDomElement(root) && root.getClientRects().length > 0;
}

function isDomElement(value: unknown): value is { getClientRects(): { readonly length: number } } {
  return typeof value === "object" && value != null && "getClientRects" in value && typeof value.getClientRects === "function";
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
