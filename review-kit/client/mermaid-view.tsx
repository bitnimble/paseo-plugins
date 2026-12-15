import type { PluginTheme } from "@getpaseo/plugin";
import { HtmlFrame, type HtmlFrameHandle } from "@getpaseo/plugin/client/ui";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { type ReactNode, createContext, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Platform, Text, type TextStyle, View } from "react-native";
import { MERMAID_MAX_DISTANCE, type MermaidOutcome, type MermaidPalette } from "../mermaid/messages";
import type { FileBlock } from "../shared/blocks";
import { messageOf } from "../shared/errors";
import { hashText } from "../shared/hash";
import { mermaidPageRpc } from "../shared/protocol";
import { blockSides } from "../shared/sides";
import { readChunked } from "./chunks";
import { IconButton } from "./controls";
import { fontSizes } from "./font-sizes";
import type { FileText } from "./file-text";
import { usePackedRpc } from "./packed";
import { MermaidRenderer } from "./mermaid-renderer";
import { hexColor, isDark } from "./palette";
import { ZoomableImage } from "./zoomable-image";

// React Native's Image draws SVG only on the web.
const FORMAT = Platform.OS === "web" ? "svg" : "png";

/** A `.mmd` file's changes drawn over its new diagram. */
export function MermaidBody({
  block,
  text,
  theme,
  distance,
  onDistance,
  noteStyle,
  fallback,
}: {
  block: FileBlock;
  text: FileText;
  theme: PluginTheme;
  distance: number;
  onDistance: (distance: number) => void;
  noteStyle: TextStyle;
  fallback: ReactNode;
}) {
  // The file's previous text, standing in while its new one loads, doesn't match the new hunks.
  const current = text.status === "ready" && !text.previous ? text.text : null;
  const sides = useMemo(() => (current == null ? null : blockSides(block, current, false)), [block, current]);
  const { outcome, pending } = useMermaidDiff(sides?.original.text ?? null, sides?.modified.text ?? null, distance, theme, true);
  const reason = text.status === "failed" ? text.error : outcome?.status === "unavailable" ? outcome.reason : null;
  if (reason != null) {
    return (
      <>
        <Text style={noteStyle}>{reason}</Text>
        {fallback}
      </>
    );
  }
  if (outcome?.status !== "ready") return <Text style={noteStyle}>Drawing the diagram…</Text>;
  return (
    <View style={{ padding: 12 }}>
      <ZoomableImage
        theme={theme}
        uri={outcome.uri}
        image={outcome}
        label="Diagram changes"
        leading={
          <View style={{ flexDirection: "row", alignItems: "center" }}>
            <IconButton
              theme={theme}
              icon="Minus"
              label="Show fewer neighbours"
              tooltipSide="start"
              disabled={pending || distance <= 1}
              onPress={() => onDistance(distance - 1)}
            />
            <Text style={{ fontSize: fontSizes(theme).sm, color: theme.colors.foregroundMuted }}>Context</Text>
            <IconButton
              theme={theme}
              icon="Plus"
              label="Show more neighbours"
              tooltipSide="start"
              disabled={pending || !outcome.truncated || distance >= MERMAID_MAX_DISTANCE}
              onPress={() => onDistance(distance + 1)}
            />
          </View>
        }
      />
    </View>
  );
}

/**
 * `source` drawn as written, any kind of diagram; `fallback` shows under the reason it couldn't be.
 * With a different `before`, the changes are drawn over it where that kind of diagram can be diffed.
 */
export function MermaidDiagram({
  before,
  source,
  theme,
  noteStyle,
  fallback,
}: {
  before: string;
  source: string;
  theme: PluginTheme;
  noteStyle: TextStyle;
  fallback: ReactNode;
}) {
  const changed = before !== source;
  const diff = useMermaidDiff(changed ? before : null, changed ? source : null, MERMAID_MAX_DISTANCE, theme, false).outcome;
  const diffed = diff?.status === "ready" ? diff : null;
  const plain = useMermaidDraw(changed && (diff == null || diffed != null) ? null : source, theme);
  const outcome = diffed ?? plain;
  if (outcome?.status === "unavailable") {
    return (
      <>
        <Text style={noteStyle}>{outcome.reason}</Text>
        {fallback}
      </>
    );
  }
  if (outcome == null) return <Text style={noteStyle}>Drawing the diagram…</Text>;
  return (
    <ZoomableImage
      theme={theme}
      uri={outcome.uri}
      image={outcome}
      label={diffed == null ? "Diagram" : "Diagram changes"}
    />
  );
}

/** Lets the diagrams in `children` draw, in a hidden frame loaded once the first is asked for. */
export function MermaidFrame({ children }: { children: ReactNode }) {
  const [renderer] = useState(() => new MermaidRenderer());
  const { wanted, attempt } = useSyncExternalStore(renderer.subscribe, renderer.snapshot);
  return (
    <MermaidRenderers.Provider value={renderer}>
      {children}
      {wanted ? <MermaidPage key={attempt} renderer={renderer} /> : null}
    </MermaidRenderers.Provider>
  );
}

const MermaidRenderers = createContext<MermaidRenderer | null>(null);

function MermaidPage({ renderer }: { renderer: MermaidRenderer }) {
  const readPage = usePackedRpc(mermaidPageRpc);
  const page = useQuery({
    queryKey: ["review-mermaid-page"],
    queryFn: () => readChunked((offset) => readPage({ offset })),
    staleTime: Infinity,
    gcTime: Infinity,
  });
  const frame = useRef<HtmlFrameHandle>(null);
  const html = useMemo(
    () =>
      page.data == null
        ? null
        : // Wide though the frame is hidden: gantt charts and others size themselves to the page.
          `<!doctype html><html><body style="width:${PAGE_WIDTH}px"><script>${page.data}</script></body></html>`,
    [page.data],
  );
  const loadError = page.error == null ? null : `The diagram renderer didn't load: ${messageOf(page.error)}`;
  useEffect(() => {
    if (loadError != null) renderer.fail(loadError);
  }, [renderer, loadError]);
  if (html == null) return null;
  return (
    <View pointerEvents="none" style={HIDDEN_FRAME}>
      <HtmlFrame
        ref={frame}
        html={html}
        autoHeight={false}
        height={1}
        onMessage={(message) => renderer.receive(message, (request) => frame.current?.postMessage(request))}
        onError={(error) => {
          if (error.type === "load") renderer.fail(`The diagram renderer didn't load: ${error.message}`);
          if (error.type === "message" && error.direction === "outbound") renderer.fail(error.message);
        }}
      />
    </View>
  );
}

const PAGE_WIDTH = 1200;
const HIDDEN_FRAME = { position: "absolute", width: 1, height: 1, opacity: 0, overflow: "hidden" } as const;

function useMermaidRenderer(): MermaidRenderer {
  const renderer = useContext(MermaidRenderers);
  if (renderer == null) throw new Error("Mermaid diagrams draw only inside a MermaidFrame.");
  return renderer;
}

function useMermaidDiff(
  before: string | null,
  after: string | null,
  distance: number,
  theme: PluginTheme,
  /** Keeps the last picture up while the next loads, for stepping `distance`. */
  keepPrevious: boolean,
): { outcome: MermaidOutcome | null; pending: boolean } {
  const renderer = useMermaidRenderer();
  const palette = useMermaidPalette(theme);
  const hashes = useMemo(() => [hashText(before ?? ""), hashText(after ?? "")], [before, after]);
  const query = useQuery({
    queryKey: ["review-mermaid", ...hashes, distance, FORMAT, JSON.stringify(palette)],
    queryFn: () => renderer.draw({ kind: "diff", before: before ?? "", after: after ?? "", distance, palette }, FORMAT),
    enabled: before != null && after != null,
    staleTime: Infinity,
    placeholderData: keepPrevious ? keepPreviousData : undefined,
  });
  return { outcome: settled(query.data, query.error), pending: query.isPlaceholderData };
}

function useMermaidDraw(source: string | null, theme: PluginTheme): MermaidOutcome | null {
  const renderer = useMermaidRenderer();
  const palette = useMermaidPalette(theme);
  const hash = useMemo(() => hashText(source ?? ""), [source]);
  const query = useQuery({
    queryKey: ["review-mermaid-draw", hash, FORMAT, JSON.stringify(palette)],
    queryFn: () => renderer.draw({ kind: "draw", source: source ?? "", palette }, FORMAT),
    enabled: source != null,
    staleTime: Infinity,
  });
  return settled(query.data, query.error);
}

function settled(data: MermaidOutcome | undefined, error: Error | null): MermaidOutcome | null {
  if (data != null) return data;
  return error == null ? null : { status: "unavailable", reason: messageOf(error) };
}

function useMermaidPalette(theme: PluginTheme): MermaidPalette {
  return useMemo((): MermaidPalette => {
    const { colors } = theme;
    return {
      dark: isDark(theme),
      background: hexColor(colors.surface0),
      surface: hexColor(colors.surface1),
      foreground: hexColor(colors.foreground),
      muted: hexColor(colors.foregroundMuted),
      border: hexColor(colors.border),
      added: hexColor(colors.statusSuccess),
      removed: hexColor(colors.statusDanger),
      changed: hexColor(colors.statusWarning),
    };
  }, [theme]);
}
