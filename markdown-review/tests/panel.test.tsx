import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginFilePanelProps } from "@getpaseo/plugin/client";
import { beforeEach, expect, jest, test } from "@jest/globals";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { StyleSheet } from "react-native";
import { ZoomableImage } from "../kit/client/zoomable-image";
import {
  type DraftComment,
  HIGHLIGHT_STYLES,
  type MarkdownEntry,
  type MarkdownRun,
  type ReviewState,
  type StateChange,
} from "../kit/shared/protocol";
import { applyStateChange } from "../kit/shared/review-state";
import { MarkdownReviewPanel } from "../client/panel";

const DOCUMENT =
  "# Plan\n\nShip it.\n\n```ts\nconst a = 1;\n```\n\n```mermaid\ngraph TD\n```\n\n| Col |\n| --- |\n| cell |\n";

const mockState: { current: ReviewState } = { current: { viewed: [], comments: [] } };
const mockChanges: StateChange[] = [];
const mockReads: string[] = [];
const mockOpened: string[] = [];
const mockMouse = { current: false };
const mockSelection: { current: string | null } = { current: null };
const mockHandlers: Record<string, (input: never) => Promise<unknown>> = {
  "markdown-review.document": async ({ path }: { path: string }) => ({
    root: "/repo",
    path: path.startsWith("/repo/") ? path.slice("/repo/".length) : path,
  }),
  "markdown-review.read": async ({ path }: { path: string }) => {
    mockReads.push(path);
    return { text: DOCUMENT };
  },
  "review.markdown": async () => ({ status: "ready", entries: ENTRIES }),
  "review.state": async () => mockState.current,
  "review.palette": async () => ({ colors: { keyword: "#c678dd" } }),
  "review.mermaid.draw": async () => ({ status: "ready", uri: "data:image/png;base64,", width: 40, height: 20, truncated: false }),
  "review.state-change": async ({ change }: { change: StateChange }) => {
    mockChanges.push(change);
    mockState.current = applyStateChange(mockState.current, change);
    return mockState.current;
  },
};

jest.mock("@getpaseo/plugin", () => ({ defineRpc: (definition: unknown) => definition }));
jest.mock("@getpaseo/plugin/client", () => ({
  useRpc: (contract: { name: string }) => mockHandlers[contract.name],
  useFileText: () => ({ status: "ready", text: DOCUMENT }),
  usePaseo: () => ({}),
  openExternalUrl: (url: string) => mockOpened.push(url),
}));
jest.mock("@getpaseo/plugin/client/ui", () => {
  const { ScrollView, Text, TextInput, View } = jest.requireActual<typeof import("react-native")>("react-native");
  return {
    Icon: () => null,
    Loading: () => <Text>Loading</Text>,
    Modal: Object.assign(() => null, { Content: View }),
    ScrollView,
    SettingsCard: View,
    SettingsRow: View,
    SettingsSelect: () => null,
    TextInput,
    useToast: () => ({ error: () => undefined, show: () => undefined }),
  };
});
jest.mock("../kit/client/web", () => ({
  hasMouse: () => mockMouse.current,
  selectedTextIn: () => mockSelection.current,
}));

const ENTRIES: MarkdownEntry[] = [
  entry({ kind: "heading", depth: 1, runs: [run("Plan")] }, 0),
  entry(
    { kind: "text", runs: [run("Ship it."), { ...run("Next"), href: "../next.md#top" }, { ...run("Site"), href: "https://x.test" }] },
    2,
  ),
  entry(
    {
      kind: "code",
      language: "ts",
      lines: [{ text: "const a = 1;", change: null, tokens: [5, HIGHLIGHT_STYLES.indexOf("keyword"), 7, -1], line: 5 }],
    },
    4,
  ),
  entry({ kind: "code", language: "mermaid", lines: [{ text: "graph TD", change: null, tokens: null, line: 9 }] }, 8),
  entry(
    {
      kind: "table",
      columns: [{ align: null, change: null }],
      rows: [
        { header: true, cells: [[run("Col")]], change: null, line: 12 },
        { header: false, cells: [[run("cell")]], change: null, line: 14 },
      ],
    },
    12,
  ),
];

const theme = {
  colors: {
    surface0: "#101010",
    surface1: "#181818",
    surface2: "#202020",
    foreground: "#ffffff",
    foregroundMuted: "#aaaaaa",
    border: "#333333",
    accent: "#3366ff",
    accentForeground: "#ffffff",
    statusSuccess: "#00aa00",
    statusDanger: "#aa0000",
    statusWarning: "#aaaa00",
  },
} as unknown as PluginTheme;

beforeEach(() => {
  mockState.current = { viewed: [], comments: [] };
  mockChanges.length = 0;
  mockReads.length = 0;
  mockOpened.length = 0;
  mockMouse.current = false;
  mockSelection.current = null;
});

function renderPanel(): void {
  const file = { path: "/repo/docs/plan.md", name: "plan.md" };
  const props = { file, theme, workspaceId: "w" } as unknown as PluginFilePanelProps;
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity } } })}>
      <MarkdownReviewPanel {...props} />
    </QueryClientProvider>,
  );
}

test("code blocks are colored by their language, and mermaid blocks drawn as diagrams", async () => {
  renderPanel();

  const diagram = await waitFor(() => screen.UNSAFE_getByType(ZoomableImage));
  const [frame] = diagram.findAll((node: typeof diagram) => typeof node.props.onLayout === "function");
  fireEvent(frame, "layout", { nativeEvent: { layout: { width: 400, height: 300 } } });
  expect(screen.getByLabelText("Diagram")).toBeTruthy();
  expect(StyleSheet.flatten(screen.getByText("const").props.style)?.color).toEqual(expect.any(String));
  expect(StyleSheet.flatten(screen.getByText(" a = 1;").props.style)?.color).toBeUndefined();
});

test("a comment on a block of an unchanged document is saved against the document's line", async () => {
  renderPanel();

  fireEvent.press(await screen.findByText("Ship it."));
  expect(screen.queryByText(/unchanged block/)).toBeNull();
  expect(screen.queryByText(/plan\.md/)).toBeNull();
  fireEvent.changeText(screen.getByLabelText("Comment on line 3"), "Say when.");
  fireEvent.press(screen.getByText("Add comment"));

  expect(await screen.findByText("1 comment")).toBeTruthy();
  expect(screen.getByText(/plan\.md/)).toBeTruthy();
  expect(mockChanges).toEqual([
    {
      kind: "comments",
      remove: [],
      save: [expect.objectContaining({ filePath: "docs/plan.md", side: "new", lineNumber: 3, body: "Say when." })],
    },
  ]);
});

test("a code line and a table row each take a comment of their own", async () => {
  renderPanel();

  fireEvent.press(await screen.findByText("const"));
  fireEvent.changeText(screen.getByLabelText("Comment on line 6"), "Name it.");
  fireEvent.press(screen.getByText("Add comment"));
  await screen.findByText("1 comment");
  fireEvent.press(screen.getByText("cell"));
  fireEvent.changeText(screen.getByLabelText("Comment on line 15"), "Fill it.");
  fireEvent.press(screen.getByText("Add comment"));

  expect(await screen.findByText("2 comments")).toBeTruthy();
  expect(mockChanges.flatMap((change) => (change.kind === "comments" ? change.save : []))).toEqual([
    expect.objectContaining({ startLine: 6, lineNumber: 6, body: "Name it.", excerpt: null }),
    expect.objectContaining({ startLine: 15, lineNumber: 15, body: "Fill it.", excerpt: null }),
  ]);
});

test("a comment on a code line or table row shows right under it", async () => {
  mockState.current = { viewed: [], comments: [saved(6, "On the const."), saved(13, "On the header.")] };
  renderPanel();

  await screen.findByText("On the header.");
  const rendered = JSON.stringify(screen.toJSON());
  const order = [" a = 1;", "On the const.", "Col", "On the header.", "cell"].map((text) => rendered.indexOf(`"${text}"`));
  expect(order.every((at) => at >= 0)).toBe(true);
  expect([...order].sort((a, b) => a - b)).toEqual(order);
});

test("with a mouse, dragging a block's + over others comments on all their lines, until released", async () => {
  mockMouse.current = true;
  renderPanel();

  fireEvent(await screen.findByLabelText("Add a comment on line 3"), "pressIn", { nativeEvent: {} });
  fireEvent(screen.getByText("Plan"), "hoverIn");
  fireEvent(screen.getByLabelText("Add a comment on line 3"), "pressOut");
  fireEvent(screen.getByText("const"), "hoverIn");
  fireEvent.changeText(screen.getByLabelText("Comment on lines 1–3"), "Tighten.");
  fireEvent.press(screen.getByText("Add comment"));

  expect(await screen.findByText("1 comment")).toBeTruthy();
  expect(mockChanges).toEqual([
    { kind: "comments", remove: [], save: [expect.objectContaining({ startLine: 1, lineNumber: 3, excerpt: null })] },
  ]);
});

test("with a mouse, shift-pressing another + widens the open comment to it", async () => {
  mockMouse.current = true;
  renderPanel();

  const plus = await screen.findByLabelText("Add a comment on line 3");
  fireEvent(plus, "pressIn", { nativeEvent: {} });
  fireEvent(plus, "pressOut");
  fireEvent(screen.getByLabelText("Add a comment on line 6"), "pressIn", { nativeEvent: { shiftKey: true } });

  expect(screen.getByLabelText("Comment on lines 3–6")).toBeTruthy();
});

test("with a mouse, text selected in a block becomes what its comment is about", async () => {
  mockMouse.current = true;
  renderPanel();

  const plus = await screen.findByLabelText("Add a comment on line 15");
  mockSelection.current = "cell";
  fireEvent(plus, "hoverIn");
  fireEvent(plus, "pressIn", { nativeEvent: {} });
  fireEvent(plus, "pressOut");
  fireEvent.changeText(screen.getByLabelText("Comment on line 15"), "Which cell?");
  fireEvent.press(screen.getByText("Add comment"));

  expect(await screen.findByText("1 comment")).toBeTruthy();
  expect(mockChanges).toEqual([
    { kind: "comments", remove: [], save: [expect.objectContaining({ lineNumber: 15, excerpt: "cell" })] },
  ]);
});

test("a link to another markdown document opens it in place, Back retraces each step, and web links open outside", async () => {
  renderPanel();

  fireEvent.press(await screen.findByText("Site"));
  expect(mockOpened).toEqual(["https://x.test"]);
  expect(screen.queryByLabelText("Back")).toBeNull();

  fireEvent.press(screen.getByText("Next"));
  await screen.findByLabelText("Back");
  fireEvent.press(await screen.findByText("Next"));
  await waitFor(() => expect(mockReads).toEqual(["/repo/next.md", "/next.md"]));

  fireEvent.press(await screen.findByLabelText("Back"));
  fireEvent.press(await screen.findByLabelText("Back"));
  await waitFor(() => expect(screen.queryByLabelText("Back")).toBeNull());
  expect(screen.getByText("Ship it.")).toBeTruthy();
});

function entry(block: MarkdownEntry["block"], line: number): MarkdownEntry {
  return { change: "same", quote: 0, list: null, block, lines: { side: "new", start: line, end: line } };
}

function run(text: string): MarkdownRun {
  return { text, strong: false, em: false, code: false, strike: false, href: null, image: false, change: null };
}

function saved(lineNumber: number, body: string): DraftComment {
  return {
    id: body,
    filePath: "docs/plan.md",
    side: "new",
    startLine: lineNumber,
    lineNumber,
    body,
    context: {
      hunkHeader: "",
      targetLine: { oldLineNumber: lineNumber, newLineNumber: lineNumber, type: "context", content: "" },
      lines: [],
    },
    suggestion: null,
    excerpt: null,
    createdAt: "2026-11-29T00:00:00.000Z",
  };
}
