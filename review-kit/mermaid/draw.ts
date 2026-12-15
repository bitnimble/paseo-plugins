import mermaid from "mermaid";
import type { HostElement, SvgDocument, SvgElement } from "svgdom";
import { messageOf } from "../shared/errors";
import { type Diagram, diffDiagrams, diffSource } from "./diagram";
import type { MermaidDiff, MermaidDraw, MermaidPalette } from "./messages";
import { paintDiff } from "./paint";
import { edgeDomIds, readDiagram } from "./read-diagram";

const CATEGORY_HUES = [215, 150, 35, 330, 265, 185, 5, 95, 50, 295, 170, 240];

/** SVG markup sized in points, or why there is none. */
export type Drawing =
  | { readonly status: "ready"; readonly svg: string; readonly width: number; readonly height: number; readonly truncated: boolean }
  | { readonly status: "unavailable"; readonly reason: string };

export interface DrawingFont {
  readonly family: string;
  readonly size: number;
}

/** Draws with the global `document` mermaid renders into; one drawing at a time, as they share it. */
export class MermaidDrawer {
  private renders = 0;

  /** `securityLevel` "strict" sanitizes labels with DOMPurify, which needs a real DOM rather than svgdom. */
  constructor(
    private readonly document: SvgDocument,
    private readonly font: DrawingFont,
    private readonly securityLevel: "strict" | "loose",
  ) {}

  async diff({ before, after, palette, distance }: MermaidDiff): Promise<Drawing> {
    mermaid.initialize(this.diffConfig(palette));
    const [old, current] = await Promise.all([parse(before, "before"), parse(after, "after")]);
    if (typeof old === "string") return unavailable(old);
    if (typeof current === "string") return unavailable(current);
    const either = current ?? old;
    if (either == null) return unavailable("Both sides are empty.");
    if (old != null && current != null && old.kind !== current.kind) return unavailable("The diagram changed kind.");
    const diff = diffDiagrams(old ?? emptyDiagram(either), current ?? emptyDiagram(either), distance);
    if (diff == null) return unavailable("No node, link or group changed.");

    const source = diffSource(diff);
    const union = await mermaid.mermaidAPI.getDiagramFromText(source);
    const { svg, svgId, host } = await this.render(source);
    if (svg == null) return unavailable("Mermaid drew nothing.");
    paintDiff(svg, svgId, diff, edgeDomIds(union.type, union.db), palette, this.document);
    return sized(svg, host, diff.truncated);
  }

  async draw({ source, palette }: MermaidDraw): Promise<Drawing> {
    mermaid.initialize(this.writtenConfig(palette));
    try {
      await mermaid.parse(source);
    } catch (error) {
      return unavailable(`The diagram doesn't parse: ${messageOf(error)}`);
    }
    const { svg, host } = await this.render(source);
    return svg == null ? unavailable("Mermaid drew nothing.") : sized(svg, host, false);
  }

  private async render(source: string): Promise<{ svg: SvgElement | null; svgId: string; host: HostElement }> {
    const svgId = `review-mermaid-${this.renders++}`;
    const host = this.document.createElement("div");
    host.innerHTML = (await mermaid.render(svgId, source)).svg;
    return { svg: host.firstChild, svgId, host };
  }

  /** Categorical colors set outright: derived from a dark primary, a pie's slices and a mindmap's branches go black. */
  private writtenConfig(palette: MermaidPalette): MermaidConfig {
    const hues = CATEGORY_HUES.map((hue) => (palette.dark ? `hsl(${hue}, 45%, 38%)` : `hsl(${hue}, 65%, 82%)`));
    const scale = (prefix: string, colors: readonly string[]) =>
      Object.fromEntries(colors.map((color, index) => [`${prefix}${index}`, color]));
    return {
      ...this.baseConfig(),
      theme: "base",
      themeVariables: {
        ...this.baseVariables(palette),
        primaryColor: hues[0],
        secondaryColor: hues[1],
        tertiaryColor: hues[2],
        pieStrokeColor: palette.background,
        pieOuterStrokeColor: palette.border,
        ...Object.fromEntries(hues.map((color, index) => [`pie${index + 1}`, color])),
        ...scale("cScale", hues),
        ...scale("cScaleLabel", hues.map(() => palette.foreground)),
        ...scale("git", hues.slice(0, 8)),
        ...scale("gitBranchLabel", hues.slice(0, 8).map(() => palette.foreground)),
      },
    };
  }

  /** Neutral, so the changes painted over it stand out. */
  private diffConfig(palette: MermaidPalette): MermaidConfig {
    return {
      ...this.baseConfig(),
      theme: "base",
      themeVariables: {
        ...this.baseVariables(palette),
        primaryColor: palette.surface,
        secondaryColor: palette.surface,
        tertiaryColor: palette.background,
        mainBkg: palette.surface,
        nodeBorder: palette.border,
        clusterBkg: palette.background,
        clusterBorder: palette.border,
      },
    };
  }

  private baseConfig() {
    return {
      startOnLoad: false,
      securityLevel: this.securityLevel,
      htmlLabels: false,
      flowchart: { htmlLabels: false },
      fontFamily: this.font.family,
    } as const satisfies MermaidConfig;
  }

  private baseVariables(palette: MermaidPalette) {
    return {
      darkMode: palette.dark,
      fontFamily: this.font.family,
      fontSize: `${this.font.size}px`,
      background: palette.background,
      primaryTextColor: palette.foreground,
      primaryBorderColor: palette.border,
      lineColor: palette.muted,
      textColor: palette.foreground,
      titleColor: palette.foreground,
      edgeLabelBackground: palette.background,
      // Mermaid's default drop shadow is a light glow on dark palettes.
      dropShadow: "none",
    };
  }
}

type MermaidConfig = Parameters<typeof mermaid.initialize>[0];

function sized(svg: SvgElement, host: HostElement, truncated: boolean): Drawing {
  const [, , width, height] = (svg.getAttribute("viewBox") ?? "").split(/\s+/).map(Number);
  if (!(width > 0 && height > 0)) return unavailable("Mermaid drew nothing.");
  svg.setAttribute("width", String(width));
  svg.setAttribute("height", String(height));
  svg.setAttribute("style", "");
  return { status: "ready", svg: host.innerHTML, width, height, truncated };
}

/** A string explains why the side can't be drawn; null is an empty side. */
async function parse(text: string, side: "before" | "after"): Promise<Diagram | string | null> {
  if (text.trim() === "") return null;
  try {
    const parsed = await mermaid.mermaidAPI.getDiagramFromText(text);
    return readDiagram(parsed.type, parsed.db) ?? "Visual diffs draw flowcharts and class diagrams.";
  } catch (error) {
    return `The diagram ${side} this change doesn't parse: ${messageOf(error)}`;
  }
}

function emptyDiagram({ kind, direction }: Diagram): Diagram {
  return { kind, direction, nodes: [], edges: [], groups: [] };
}

function unavailable(reason: string): Drawing {
  return { status: "unavailable", reason };
}
