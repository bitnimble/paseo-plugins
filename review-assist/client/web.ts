import { Platform } from "react-native";
import { MONOSPACE } from "../kit/client/palette";
import { hasMouse } from "../kit/client/web";
import type { MonacoAsset } from "../shared/protocol";
import type { CodeMetrics } from "./diff-styles";
import type { CodeEditor, EditorContainer, Monaco } from "./monaco/api";

// This plugin typechecks without the DOM library.
interface ElementNode {
  id: string;
  title: string;
  textContent: string;
  readonly style: { fontSize: string; lineHeight: string; height: string; minHeight: string };
  classList: { add(...names: string[]): void };
  appendChild(child: ElementNode): void;
  setAttribute(name: string, value: string): void;
  addEventListener(
    type: "pointerdown" | "keydown",
    listener: (event: { readonly key?: string; preventDefault(): void; stopPropagation(): void }) => void,
  ): void;
}

interface ScriptElement {
  src: string;
  onload: (() => void) | null;
  onerror: (() => void) | null;
}

interface AmdRequire {
  (modules: readonly string[], onLoad: (...modules: unknown[]) => void, onError: (error: unknown) => void): void;
}

declare const document: {
  createElement(tagName: "script"): ScriptElement;
  createElement(tagName: "style" | "div"): ElementNode;
  head: { appendChild(element: ScriptElement | ElementNode): void };
  getElementById(id: string): object | null;
  documentElement: {
    classList: { toggle(name: string, force: boolean): void };
    style: { setProperty(name: string, value: string): void };
  };
};

declare const window: {
  require?: AmdRequire;
  MonacoEnvironment?: { getWorker(): unknown };
};

interface QueryNode {
  readonly style: { top: string; visibility: string };
  readonly parentElement: QueryNode | null;
  querySelectorAll(selector: string): Iterable<QueryNode>;
}

declare class MutationObserver {
  constructor(callback: () => void);
  observe(
    target: QueryNode,
    options: { childList: boolean; subtree: boolean; attributes: boolean; attributeFilter: readonly string[] },
  ): void;
  disconnect(): void;
}

interface WheelLike {
  readonly deltaX: number;
  readonly deltaY: number;
  readonly shiftKey: boolean;
  preventDefault(): void;
}

interface WheelTarget {
  addEventListener(type: "wheel", listener: (event: WheelLike) => void, options: { passive: boolean }): void;
  removeEventListener(type: "wheel", listener: (event: WheelLike) => void): void;
}

interface DomElement {
  closest(selector: string): DomElement | null;
  contains(node: DomElement): boolean;
  getBoundingClientRect(): { readonly left: number; readonly right: number; readonly bottom: number };
}

interface MouseCrossing {
  readonly target: MouseNode;
  readonly relatedTarget: MouseNode | null;
  readonly clientX: number;
  readonly clientY: number;
  stopPropagation(): void;
}

interface MouseNode {
  readonly style: { readonly left: string; readonly top: string; readonly width: string; readonly height: string };
  closest(selector: string): MouseNode | null;
  contains(node: MouseNode): boolean;
  dispatchEvent(event: MouseEvent): boolean;
  addEventListener(type: "mouseleave" | "mousemove", listener: (event: MouseCrossing) => void, capture: boolean): void;
  removeEventListener(type: "mouseleave" | "mousemove", listener: (event: MouseCrossing) => void, capture: boolean): void;
}

declare class MouseEvent {
  constructor(type: "mouseleave", init: { clientX: number; clientY: number });
}

interface PointerTarget {
  addEventListener(type: "pointerdown", listener: (event: { readonly target: unknown }) => void, capture: boolean): void;
  removeEventListener(type: "pointerdown", listener: (event: { readonly target: unknown }) => void, capture: boolean): void;
}

declare class Blob {
  constructor(parts: readonly string[], options: { type: string });
}
declare const URL: { createObjectURL(blob: Blob): string; revokeObjectURL(url: string): void };
declare class Worker {
  constructor(url: string);
}

const STICKY_STYLE_ID = "review-assist-sticky";
const UI_SMALL_TEXT_VAR = "--review-assist-small-text";
const HOVER_SELECTOR = ".monaco-resizable-hover";
// 1px over Monaco's own 3px, for fractional positions.
const HOVER_EDGE_PX = 4;
const EDITOR_HOST_CLASS = "review-editor-host";
/** Over the editor's own layers, such as its scrollbars, and under its context menu. */
export const EDITOR_LAYERS_Z_INDEX = 100;

const EXTRA_CSS = `
.review-comment-glyph { cursor: pointer; opacity: 0.8; }
.review-comment-glyph:hover { opacity: 1; }
[data-reviewresize] { cursor: col-resize; }
.margin-view-overlays .insert-sign:not(.review-sign), .margin-view-overlays .delete-sign:not(.review-sign) { display: none !important; }
.review-scope, .review-scope-margin {
  box-sizing: border-box;
  background-color: var(--vscode-editor-rangeHighlightBackground);
  border: 0 solid var(--vscode-editor-rangeHighlightBorder);
}
.review-scope { border-right-width: 1px; }
.review-scope-margin { border-left-width: 1px; }
.review-scope-first { border-top-width: 1px; }
.review-scope-last { border-bottom-width: 1px; }
.review-resizing, .review-resizing * { user-select: none !important; cursor: col-resize !important; }
[data-reviewcards] { overflow: clip !important; }
.monaco-editor .reference-zone-widget .ref-tree { font-family: var(--paseo-ui-font, inherit); font-size: var(${UI_SMALL_TEXT_VAR}, 12px); }
.monaco-editor .reference-zone-widget .ref-tree .reference { font-family: ${MONOSPACE}; }
.review-code-lines { font-family: ${MONOSPACE}; white-space: pre; tab-size: 4; }
.review-jump-glyph { cursor: pointer; opacity: 0.8; }
.review-jump-glyph:hover { opacity: 1; }
.review-jump-margin { z-index: 1; } /* else the margin's overlays cover it */
.${EDITOR_HOST_CLASS} { z-index: auto !important; } /* a View's own z-index 0 traps the context menu under the comment cards */
.review-jump-margin .review-jump-glyph { opacity: 0; width: 18px; text-align: center; }
.review-jump-margin:hover .review-jump-glyph, .review-jump-margin .review-jump-glyph:focus-visible { opacity: 1; }
`;

export function setSmallTextSize(size: number): void {
  if (Platform.OS === "web") document.documentElement.style.setProperty(UI_SMALL_TEXT_VAR, `${size}px`);
}

/** Backs the `STICKY` data attribute; idempotent. */
export function installStickyStyle(): void {
  if (Platform.OS !== "web" || document.getElementById(STICKY_STYLE_ID) != null) return;
  const style = document.createElement("style");
  style.id = STICKY_STYLE_ID;
  style.textContent = "[data-reviewsticky] { position: sticky !important; top: 0; }";
  document.head.appendChild(style);
}

/** Holds the resize cursor, and stops text selection, wherever the pointer wanders mid-drag. */
export function markResizing(resizing: boolean): void {
  if (Platform.OS === "web") document.documentElement.classList.toggle("review-resizing", resizing);
}

/** Monaco is mouse-and-keyboard software: phones and tablets get the built-in renderer. */
export function isMonacoSupported(): boolean {
  return hasMouse();
}

export function asEditorContainer(node: object): EditorContainer {
  return node as unknown as EditorContainer;
}

/** Keeps the `−` of a wrapped deleted line on its first row only, in a unified diff editor's deleted-line zones. */
export function signFirstDeletedRows(container: object): () => void {
  const root = container as unknown as QueryNode;
  const update = (): void => {
    const zones = [...root.querySelectorAll(".inline-deleted-margin-view-zone")];
    if (zones.length === 0) return;
    // The original editor shows only a line-number column here, numbering each line on its first row.
    const starts = new Set<number>();
    for (const number of root.querySelectorAll(".editor.original .margin-view-overlays .line-numbers")) {
      starts.add(parseFloat(number.parentElement?.style.top ?? ""));
    }
    for (const zone of zones) {
      const zoneTop = parseFloat(zone.style.top);
      for (const sign of zone.querySelectorAll(".delete-sign")) {
        const visibility = starts.has(zoneTop + parseFloat(sign.style.top)) ? "" : "hidden";
        // Unchanged writes would requeue the observer forever.
        if (sign.style.visibility !== visibility) sign.style.visibility = visibility;
      }
    }
  };
  const observer = new MutationObserver(update);
  observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["style"] });
  update();
  return () => observer.disconnect();
}

/** Scrolls an editor that ignores the wheel sideways, for a horizontal or shift-held wheel over `container`; returns a stop. */
export function scrollSidewaysOnWheel(container: object, editor: CodeEditor): () => void {
  // Not the editor's own node: Monaco replaces that on every model swap.
  const node = container as unknown as WheelTarget;
  const onWheel = (event: WheelLike): void => {
    const sideways = event.shiftKey
      ? event.deltaX || event.deltaY
      : Math.abs(event.deltaX) > Math.abs(event.deltaY)
        ? event.deltaX
        : 0;
    if (sideways === 0) return;
    editor.setScrollLeft(editor.getScrollLeft() + sideways);
    event.preventDefault();
  };
  node.addEventListener("wheel", onWheel, { passive: false });
  return () => node.removeEventListener("wheel", onWheel);
}

/**
 * Monaco's moved-code Compare focuses its editor, and an editor newly focused drops the compare unless its cursor
 * is in the moved code; returns a stop.
 */
export function keepMovedCodeCompare(container: object, editors: readonly CodeEditor[]): () => void {
  const node = container as unknown as PointerTarget;
  const onPointerDown = (event: { readonly target: unknown }): void => {
    const bar = (event.target as Partial<DomElement> | null)?.closest?.(".diff-moved-code-block");
    if (bar == null) return;
    const editor = editors.find((candidate) => (candidate.getDomNode() as DomElement | null)?.contains(bar) === true);
    const { left, right, bottom } = bar.getBoundingClientRect();
    // The bar sits in a zone just above the moved code's first line.
    const line = editor?.getTargetAtClientPoint((left + right) / 2, bottom + 2)?.position?.lineNumber;
    if (editor != null && line != null) editor.setPosition({ lineNumber: line, column: 1 });
  };
  node.addEventListener("pointerdown", onPointerDown, true);
  return () => node.removeEventListener("pointerdown", onPointerDown, true);
}

/** Stops Monaco closing a hover rendered outside its editor when the pointer moves from the editor onto it; returns a stop. */
export function keepHoverOnPointerCrossing(container: object): () => void {
  const editor = container as unknown as MouseNode;
  let crossing: { readonly hover: MouseNode; readonly exited: MouseNode[] } | null = null;
  const end = (): void => {
    crossing?.hover.removeEventListener("mousemove", onHoverMove, false);
    crossing?.hover.removeEventListener("mouseleave", onHoverLeave, false);
    crossing = null;
  };
  const replay = ({ clientX, clientY }: MouseCrossing): void => {
    const exited = crossing?.exited ?? [];
    end();
    for (const node of exited) node.dispatchEvent(new MouseEvent("mouseleave", { clientX, clientY }));
  };
  const onLeave = (event: MouseCrossing): void => {
    const hover = event.relatedTarget?.closest(HOVER_SELECTOR) ?? null;
    if (hover == null) return;
    // Monaco keeps the hover only if the leave lands 3px inside it; a crossing is always at its edge.
    event.stopPropagation();
    if (crossing?.hover !== hover) {
      end();
      crossing = { hover, exited: [] };
      hover.addEventListener("mousemove", onHoverMove, false);
      hover.addEventListener("mouseleave", onHoverLeave, false);
    }
    crossing.exited.push(event.target);
  };
  const onHoverMove = (event: MouseCrossing): void => {
    if (crossing == null) return;
    // Else Monaco's document _mouseLeaveMonitor reads this move as a leave at the edge.
    if (atHoverEdge(crossing.hover, event)) event.stopPropagation();
    else replay(event);
  };
  const onHoverLeave = (event: MouseCrossing): void => {
    if (event.relatedTarget != null && editor.contains(event.relatedTarget)) end();
    else replay(event);
  };
  editor.addEventListener("mouseleave", onLeave, true);
  return () => {
    end();
    editor.removeEventListener("mouseleave", onLeave, true);
  };
}

function atHoverEdge(hover: MouseNode, { clientX, clientY }: MouseCrossing): boolean {
  const [left, top, width, height] = [hover.style.left, hover.style.top, hover.style.width, hover.style.height].map(parseFloat);
  if (![left, top, width, height].every(Number.isFinite)) return false;
  const inside =
    clientX >= left + HOVER_EDGE_PX &&
    clientX <= left + width - HOVER_EDGE_PX &&
    clientY >= top + HOVER_EDGE_PX &&
    clientY <= top + height - HOVER_EDGE_PX;
  return !inside;
}

/** Monaco styles overflow widgets through an ancestor carrying its root class. */
export function asOverflowHost(node: object): EditorContainer {
  (node as unknown as ElementNode).classList.add("monaco-editor");
  return asEditorContainer(node);
}

/**
 * Themes what Monaco mounts beside its editor in here, like a context menu under `fixedOverflowWidgets`, and lets
 * it stack over sibling layers; a layer over the editor takes `EDITOR_LAYERS_Z_INDEX`.
 */
export function asEditorHost(node: object): EditorContainer {
  (node as unknown as ElementNode).classList.add("monaco-component", EDITOR_HOST_CLASS);
  return asEditorContainer(node);
}

export function createDetachedNode(): EditorContainer {
  return asEditorContainer(document.createElement("div"));
}

/** A block of plain code lines, as Monaco's view zones take. */
export function codeLinesNode(lines: readonly string[], className: string, metrics: CodeMetrics): EditorContainer {
  const node = document.createElement("div");
  node.classList.add("review-code-lines", className);
  node.style.fontSize = `${metrics.fontSize}px`;
  node.style.lineHeight = `${metrics.lineHeight}px`;
  for (const line of lines) {
    const row = document.createElement("div");
    row.textContent = line;
    row.style.minHeight = `${metrics.lineHeight}px`;
    node.appendChild(row);
  }
  return asEditorContainer(node);
}

/** A removed block's margin, with a jump button shown on hover. */
export function jumpMarginNode(label: string, lineHeight: number, onJump: () => void): EditorContainer {
  const node = document.createElement("div");
  node.classList.add("gutter-delete", "review-jump-margin");
  const button = document.createElement("div");
  button.classList.add("codicon", "codicon-link-external", "review-jump-glyph");
  button.style.height = `${lineHeight}px`;
  button.style.lineHeight = `${lineHeight}px`;
  button.title = label;
  button.setAttribute("role", "button");
  button.setAttribute("aria-label", label);
  button.setAttribute("tabindex", "0");
  // Not mousedown: Monaco's pointerdown handler cancels it.
  button.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    event.stopPropagation();
    onJump();
  });
  button.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    event.stopPropagation();
    onJump();
  });
  node.appendChild(button);
  return asEditorContainer(node);
}

/** Runs Monaco's AMD build from text, since the plugin's files are not served over HTTP. */
export async function injectMonaco(read: (asset: MonacoAsset) => Promise<string>): Promise<Monaco> {
  if (!isMonacoSupported()) {
    throw new Error("Monaco runs only in the Paseo web and desktop apps on a computer.");
  }
  const loaded = await requireMonaco().catch(() => null);
  if (loaded != null) return loaded;
  const [script, css, worker] = await Promise.all([read("script"), read("css"), read("worker")]);
  const style = document.createElement("style");
  style.textContent = css + EXTRA_CSS;
  document.head.appendChild(style);
  // The official AMD entry wraps its worker the same way: it reports ready once its code has run.
  const workerUrl = blobUrl(`${worker}\nglobalThis.postMessage({ type: "vscode-worker-ready" });`);
  window.MonacoEnvironment = { getWorker: () => new Worker(workerUrl) };
  const scriptUrl = blobUrl(script);
  try {
    await loadScript(scriptUrl);
  } finally {
    URL.revokeObjectURL(scriptUrl);
  }
  return await requireMonaco();
}

function requireMonaco(): Promise<Monaco> {
  const loader = window.require;
  if (loader == null) {
    return Promise.reject(new Error("The Monaco AMD loader is not installed."));
  }
  return new Promise<Monaco>((resolve, reject) => {
    loader(["review-assist/monaco"], (monaco) => resolve(monaco as Monaco), reject);
  });
}

function blobUrl(text: string): string {
  return URL.createObjectURL(new Blob([text], { type: "text/javascript" }));
}

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = src;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Could not run Monaco; is a blob: script blocked by a Content-Security-Policy?"));
    document.head.appendChild(script);
  });
}
