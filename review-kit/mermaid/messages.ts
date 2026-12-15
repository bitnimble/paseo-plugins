/** How many links from a change a diagram's diff keeps, until its reader asks for more or fewer. */
export const MERMAID_DEFAULT_DISTANCE = 1;
export const MERMAID_MAX_DISTANCE = 9;

/** Hex colors, as mermaid's theme variables take them. */
export interface MermaidPalette {
  readonly dark: boolean;
  readonly background: string;
  readonly surface: string;
  readonly foreground: string;
  readonly muted: string;
  readonly border: string;
  readonly added: string;
  readonly removed: string;
  readonly changed: string;
}

/** `before` laid over `after`, keeping nodes within `distance` links of a change. */
export interface MermaidDiff {
  readonly kind: "diff";
  readonly before: string;
  readonly after: string;
  readonly distance: number;
  readonly palette: MermaidPalette;
}

/** Any kind of diagram, drawn as written. */
export interface MermaidDraw {
  readonly kind: "draw";
  readonly source: string;
  readonly palette: MermaidPalette;
}

export type MermaidJob = MermaidDiff | MermaidDraw;

/** SVG for the web, PNG where images can't be SVG. */
export type MermaidFormat = "svg" | "png";

/** `width` and `height` in points; a PNG has twice the pixels. `truncated` when nodes were left out. */
export type MermaidOutcome =
  | { readonly status: "ready"; readonly uri: string; readonly width: number; readonly height: number; readonly truncated: boolean }
  /** Why there is no picture, such as a kind it does not diff or a parse error. */
  | { readonly status: "unavailable"; readonly reason: string };

export type MermaidRequest = MermaidJob & { readonly id: number; readonly format: MermaidFormat };

/** What the drawing page posts to its host: once loaded, then an outcome per request, or why it failed to draw one. */
export type MermaidPageMessage =
  | { readonly type: "ready" }
  | { readonly type: "outcome"; readonly id: number; readonly outcome: MermaidOutcome }
  | { readonly type: "failed"; readonly id: number; readonly reason: string };
