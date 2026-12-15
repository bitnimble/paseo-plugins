import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginFilePanelProps } from "@getpaseo/plugin/client";
import { beforeEach, expect, jest, test } from "@jest/globals";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { Image, Modal, type StyleProp, StyleSheet, type TextStyle } from "react-native";
import { ZoomableImage } from "../kit/client/zoomable-image";
import type { MermaidRequest } from "../kit/mermaid/messages";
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
const mockImages: string[] = [];
const mockWebImages = { current: true };
const mockActions = new Map<string, () => void>();
const mockFrameRequests: { html: string; request: MermaidRequest }[] = [];
const mockMouse = { current: false };
const mockSelection: { current: string | null } = { current: null };
const mockEntries: { current: MarkdownEntry[] | null } = { current: null };
const mockHandlers: Record<string, (input: never) => Promise<unknown>> = {
  "markdown-review.document": async ({ path }: { path: string }) => ({
    root: "/repo",
    path: path.startsWith("/repo/") ? path.slice("/repo/".length) : path,
  }),
  "markdown-review.read": async ({ path }: { path: string }) => {
    mockReads.push(path);
    return { text: DOCUMENT };
  },
  "review.markdown": async () => ({ status: "ready", entries: mockEntries.current ?? ENTRIES }),
  "review.state": async () => mockState.current,
  "review.palette": async () => ({ colors: { keyword: "#c678dd" } }),
  "review.image": async ({ path }: { path: string }) => {
    mockImages.push(path);
    if (path.endsWith("missing.png")) throw new Error("No such file");
    return { uri: "data:image/png;base64,AQID" };
  },
  "review.mermaid.page": async () => ({ text: "drawMermaid()", total: "drawMermaid()".length }),
  "review.state-change": async ({ change }: { change: StateChange }) => {
    mockChanges.push(change);
    mockState.current = applyStateChange(mockState.current, change);
    return mockState.current;
  },
};

jest.mock("@getpaseo/plugin", () => ({
  defineRpc: (definition: unknown) => definition,
  defineSettings: (definition: unknown) => definition,
}));
jest.mock("@getpaseo/plugin/client", () => ({
  useRpc: (contract: { name: string }) => mockHandlers[contract.name],
  useFileText: () => ({ status: "ready", text: DOCUMENT }),
  usePaseo: () => ({}),
  useSettings: () => ({ status: "ready", values: { webImages: mockWebImages.current }, revision: "" }),
  openExternalUrl: (url: string) => mockOpened.push(url),
  useWorkspace: () => "host",
  useAgents: () => [],
  useAgent: () => null,
  useActionScope: (name: string, options?: { active?: boolean }) => (options?.active === false ? null : { name }),
  useActionHandler: (action: string, handler: () => void, options?: { enabled?: boolean; scope?: unknown }) => {
    if (options?.enabled === false || options?.scope === null) mockActions.delete(action);
    else mockActions.set(action, handler);
  },
}));
jest.mock("@getpaseo/plugin/client/ui", () => {
  const { ScrollView, Text, TextInput, View } = jest.requireActual<typeof import("react-native")>("react-native");
  const { forwardRef, useEffect, useImperativeHandle } = jest.requireActual<typeof import("react")>("react");
  const HtmlFrame = forwardRef(function HtmlFrame(
    { html, onMessage }: { html: string; onMessage(message: unknown): void },
    ref,
  ) {
    useImperativeHandle(ref, () => ({
      postMessage: (request: MermaidRequest) => {
        mockFrameRequests.push({ html, request });
        const outcome = { status: "ready", uri: "data:image/png;base64,", width: 40, height: 20, truncated: false };
        setTimeout(() => onMessage({ type: "outcome", id: request.id, outcome }));
      },
    }));
    useEffect(() => onMessage({ type: "ready" }), []);
    return null;
  });
  return {
    HtmlFrame,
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
  HOVER_LINK: { reviewlink: "" },
  installLinkStyle: () => undefined,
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
  mockImages.length = 0;
  mockWebImages.current = true;
  mockMouse.current = false;
  mockSelection.current = null;
  mockEntries.current = null;
  mockActions.clear();
  mockFrameRequests.length = 0;
});

/** Runs `action` as its keybinding would; false when nothing takes it. */
function runAction(action: string): boolean {
  const handler = mockActions.get(action);
  if (handler == null) return false;
  act(handler);
  return true;
}

let queryClient = new QueryClient();

function renderPanel(panelTheme: PluginTheme = theme): void {
  const file = { path: "/repo/docs/plan.md", name: "plan.md" };
  const props = { file, theme: panelTheme, workspaceId: "w" } as unknown as PluginFilePanelProps;
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity } } });
  render(
    <QueryClientProvider client={queryClient}>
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
  expect(mockFrameRequests).toEqual([
    {
      html: expect.stringContaining("<script>drawMermaid()</script>"),
      request: expect.objectContaining({ kind: "draw", source: "graph TD", format: "png" }),
    },
  ]);
  expect(StyleSheet.flatten(screen.getByText("const").props.style)?.color).toEqual(expect.any(String));
  expect(StyleSheet.flatten(screen.getByText(" a = 1;").props.style)?.color).toBeUndefined();
});

test("a comment on a block of an unchanged document is saved against the document's line", async () => {
  renderPanel();

  fireEvent.press(await screen.findByText("Ship it."));
  fireEvent.press(screen.getByLabelText("Comment here"));
  expect(screen.queryByText(/unchanged block/)).toBeNull();
  expect(screen.queryByText("1 comment")).toBeNull();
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

test("tapping a code line comments on it, and tapping a table cell on that cell alone", async () => {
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
    expect.objectContaining({ startLine: 15, lineNumber: 15, body: "Fill it.", excerpt: "cell" }),
  ]);
});

test("on a touchscreen, selected text offers a comment on just that text, and releasing the long-press isn't a tap", async () => {
  renderPanel();

  const text = await screen.findByText("Ship it.");
  fireEvent(text, "selectionChange", { nativeEvent: { selection: { start: 0, end: 4 } } });
  fireEvent.press(text);
  expect(screen.queryByLabelText("Comment here")).toBeNull();
  fireEvent.press(screen.getByLabelText("Comment on selection"));
  fireEvent.changeText(screen.getByLabelText("Comment on line 3"), "Ship what?");
  fireEvent.press(screen.getByText("Add comment"));

  expect(await screen.findByText("1 comment")).toBeTruthy();
  expect(mockChanges).toEqual([
    { kind: "comments", remove: [], save: [expect.objectContaining({ lineNumber: 3, excerpt: "Ship" })] },
  ]);
});

test("a tapped block's menu pops over the screen, its links under Links with where they go, and Actions after", async () => {
  renderPanel();

  fireEvent.press(await screen.findByText("Ship it."));

  const popover = screen.UNSAFE_getByType(Modal);
  expect(popover.findByProps({ children: "Links" })).toBeTruthy();
  expect(screen.getByText("../next.md#top")).toBeTruthy();
  expect(screen.getByText("https://x.test")).toBeTruthy();
  const rendered = JSON.stringify(screen.toJSON());
  expect(rendered.indexOf('"Links"')).toBeLessThan(rendered.indexOf('"Actions"'));
  expect(rendered.indexOf('"https://x.test"')).toBeLessThan(rendered.indexOf('"Actions"'));

  fireEvent.press(screen.getByLabelText("Close menu"));
  expect(screen.UNSAFE_queryByType(Modal)).toBeNull();
});

test("a new comment's box takes focus once it's laid out, not before", async () => {
  const { focus } = jest.requireActual<{ default: { focus: jest.Mock } }>("react-native/jest/MockNativeMethods").default;
  renderPanel();

  fireEvent.press(await screen.findByText("const"));
  const box = screen.getByLabelText("Comment on line 6");
  focus.mockClear();
  fireEvent(box, "layout", { nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 64 } } });
  fireEvent(box, "layout", { nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 80 } } });

  expect(focus).toHaveBeenCalledTimes(1);
});

test("on a touchscreen, a selection reads across a block's styled runs", async () => {
  renderPanel();

  fireEvent(await screen.findByText("Ship it."), "selectionChange", { nativeEvent: { selection: { start: 5, end: 10 } } });
  fireEvent.press(screen.getByLabelText("Comment on selection"));

  expect(screen.getByText("it.Ne")).toBeTruthy();
});

test("on a touchscreen, the tap that dismisses a selection does nothing, and a tap after it acts", async () => {
  const now = jest.spyOn(Date, "now").mockReturnValue(1_000);
  renderPanel();

  const text = await screen.findByText("Ship it.");
  fireEvent(text, "selectionChange", { nativeEvent: { selection: { start: 0, end: 4 } } });
  fireEvent(text, "selectionChange", { nativeEvent: { selection: { start: 2, end: 2 } } });
  fireEvent.press(text);
  expect(screen.queryByLabelText("Comment here")).toBeNull();
  expect(screen.queryByLabelText("Comment on selection")).toBeNull();

  now.mockReturnValue(5_000);
  fireEvent.press(text);
  expect(screen.getByLabelText("Comment here")).toBeTruthy();
  now.mockRestore();
});

test("on a touchscreen, tapping a block again closes its menu, and tapping another block replaces it", async () => {
  renderPanel();

  const text = await screen.findByText("Ship it.");
  fireEvent.press(text);
  fireEvent.press(text);
  expect(screen.queryByLabelText("Site")).toBeNull();

  fireEvent.press(text);
  fireEvent.press(screen.getByText("const"));
  expect(screen.queryByLabelText("Site")).toBeNull();
  expect(screen.getByLabelText("Comment on line 6")).toBeTruthy();
});

test("on a touchscreen, tapping another block while a comment is open offers to widen it there", async () => {
  renderPanel();

  fireEvent.press(await screen.findByText("const"));
  fireEvent.press(screen.getByText("Ship it."));
  fireEvent.press(screen.getByLabelText("Widen comment to here"));
  fireEvent.changeText(screen.getByLabelText("Comment on lines 3–6"), "All of it.");
  fireEvent.press(screen.getByText("Add comment"));

  expect(await screen.findByText("1 comment")).toBeTruthy();
  expect(mockChanges).toEqual([
    { kind: "comments", remove: [], save: [expect.objectContaining({ startLine: 3, lineNumber: 6, excerpt: null })] },
  ]);
});

test("on a touchscreen, of two cells alike only the tapped one is marked", async () => {
  mockEntries.current = [
    entry(
      {
        kind: "table",
        columns: [
          { align: null, change: null },
          { align: null, change: null },
        ],
        rows: [{ header: false, cells: [[run("Yes")], [run("Yes")]], change: null, line: 12 }],
      },
      12,
    ),
  ];
  renderPanel();

  const [, second] = await screen.findAllByText("Yes");
  fireEvent.press(second);

  expect(cellFills("Yes").slice(0, 2)).toEqual([undefined, expect.stringMatching(/^rgba\(51, 102, 255/)]);
});

test("on a touchscreen, a cell tapped while a comment is open offers a comment on just that cell, which alone is marked", async () => {
  renderPanel();

  fireEvent.press(await screen.findByText("const"));
  fireEvent.press(screen.getByText("cell"));
  expect(screen.getByLabelText("Widen comment to here")).toBeTruthy();
  fireEvent.press(screen.getByLabelText("Comment on this cell"));

  expect(screen.getByLabelText("Comment on line 15")).toBeTruthy();
  expect(cellFill("cell")).toEqual(expect.stringMatching(/^rgba\(51, 102, 255/));
  expect(cellFill("Col")).toBeUndefined();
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

test("tapping a block lists its links; a markdown one opens in place, Back retraces each step, and a web one opens outside", async () => {
  renderPanel();
  const follow = async (link: string) => {
    fireEvent.press(await screen.findByText("Ship it."));
    fireEvent.press(screen.getByLabelText(link));
  };

  await follow("Site");
  expect(mockOpened).toEqual(["https://x.test"]);
  expect(screen.queryByLabelText("Back")).toBeNull();
  expect(screen.queryByLabelText("Site")).toBeNull();

  await follow("Next");
  await screen.findByLabelText("Back");
  await follow("Next");
  await waitFor(() => expect(mockReads).toEqual(["/repo/next.md", "/next.md"]));

  fireEvent.press(await screen.findByLabelText("Back"));
  fireEvent.press(await screen.findByLabelText("Back"));
  await waitFor(() => expect(screen.queryByLabelText("Back")).toBeNull());
  expect(screen.getByText("Ship it.")).toBeTruthy();
});

test("Back and Forward step through the documents followed, by button or key, and following a link drops what's ahead", async () => {
  renderPanel();
  const follow = async () => {
    fireEvent.press(await screen.findByText("Ship it."));
    fireEvent.press(screen.getByLabelText("Next"));
  };
  await screen.findByText("Ship it.");
  expect(runAction("back")).toBe(false);
  expect(runAction("forward")).toBe(false);

  await follow();
  await follow();
  await waitFor(() => expect(mockReads).toEqual(["/repo/next.md", "/next.md"]));

  expect(runAction("back")).toBe(true);
  expect(runAction("back")).toBe(true);
  await waitFor(() => expect(screen.queryByLabelText("Back")).toBeNull());
  expect(runAction("back")).toBe(false);

  fireEvent.press(screen.getByLabelText("Forward"));
  await screen.findByLabelText("Back");
  expect(screen.getByLabelText("Forward")).toBeTruthy();

  await follow();
  await waitFor(() => expect(screen.queryByLabelText("Forward")).toBeNull());
  expect(runAction("forward")).toBe(false);
});

test("Back and Forward keys stay off while a comment or find is being typed", async () => {
  renderPanel();
  fireEvent.press(await screen.findByText("Ship it."));
  fireEvent.press(screen.getByLabelText("Next"));
  await screen.findByLabelText("Back");

  runAction("find");
  expect(runAction("back")).toBe(false);
  fireEvent(screen.getByLabelText("Find in document"), "keyPress", { nativeEvent: { key: "Escape" } });
  fireEvent.press(screen.getByText("const"));
  expect(screen.getByLabelText("Comment on line 6")).toBeTruthy();
  expect(runAction("back")).toBe(false);
  fireEvent.press(screen.getByText("Cancel"));
  expect(runAction("back")).toBe(true);
});

test("a heading folds its section away, leaving the section's comments showing", async () => {
  mockState.current = { viewed: [], comments: [saved(6, "On the const.")] };
  renderPanel();

  fireEvent.press(await screen.findByLabelText("Collapse section Plan"));

  expect(screen.queryByText("Ship it.")).toBeNull();
  expect(screen.queryByText("cell")).toBeNull();
  expect(screen.getByText("On the const.")).toBeTruthy();

  fireEvent.press(screen.getByLabelText("Expand section Plan"));

  expect(screen.getByText("Ship it.")).toBeTruthy();
});

test("a folded section counts the lines of every block in it, nested sections too, up to the next heading as high", async () => {
  const spanning = (block: MarkdownEntry["block"], start: number, end: number): MarkdownEntry => ({
    ...entry(block, start),
    lines: { side: "new", start, end },
  });
  mockEntries.current = [
    entry({ kind: "heading", depth: 1, runs: [run("Plan")] }, 0),
    spanning({ kind: "text", runs: [run("Ship it.")] }, 2, 4),
    entry({ kind: "heading", depth: 2, runs: [run("Detail")] }, 6),
    spanning({ kind: "text", runs: [run("Small print.")] }, 8, 12),
    entry({ kind: "heading", depth: 1, runs: [run("Next")] }, 14),
    entry({ kind: "text", runs: [run("After.")] }, 16),
  ];
  renderPanel();

  fireEvent.press(await screen.findByLabelText("Collapse section Detail"));
  expect(screen.getByText("~5 lines")).toBeTruthy();

  fireEvent.press(screen.getByLabelText("Collapse section Plan"));

  expect(screen.getByText("~9 lines")).toBeTruthy();
  expect(screen.queryByText("Detail")).toBeNull();
  expect(screen.getByText("After.")).toBeTruthy();
});

test("large code blocks, tables and diagrams fold to a summary, keeping their comments; small ones don't fold", async () => {
  const lines = Array.from({ length: 6 }, (_, at) => ({ text: `line${at}`, change: null, tokens: null, line: 4 + at }));
  const rows = Array.from({ length: 7 }, (_, at) => ({ header: at === 0, cells: [[run(`row${at}`)]], change: null, line: 4 + at }));
  mockEntries.current = [
    entry({ kind: "code", language: "sql", lines }, 3),
    entry({ kind: "table", columns: [{ align: null, change: null }], rows }, 3),
    entry({ kind: "code", language: null, lines: lines.slice(0, 5) }, 3),
    ENTRIES[3],
  ];
  mockState.current = { viewed: [], comments: [saved(6, "On line two.")] };
  renderPanel();

  fireEvent.press(await screen.findByLabelText("Collapse code block"));
  fireEvent.press(screen.getByLabelText("Collapse table"));
  fireEvent.press(screen.getByLabelText("Collapse diagram"));

  expect(screen.getByText("sql · 6 lines")).toBeTruthy();
  expect(screen.getByText("table · 6 rows")).toBeTruthy();
  expect(screen.getByText("mermaid diagram")).toBeTruthy();
  const rendered = JSON.stringify(screen.toJSON());
  expect(rendered).not.toContain('"line5"');
  expect(rendered.split('"line4"')).toHaveLength(2);
  expect(screen.queryByText("row6")).toBeNull();
  expect(screen.queryByLabelText("Diagram")).toBeNull();
  expect(screen.getByText("On line two.")).toBeTruthy();
  expect(screen.queryByLabelText("Collapse code block")).toBeNull();

  fireEvent.press(screen.getByLabelText("Expand table"));

  expect(screen.getByText("row6")).toBeTruthy();
});

test("a fold stays on its block when the blocks before it change", async () => {
  renderPanel();

  fireEvent.press(await screen.findByLabelText("Collapse diagram"));
  mockEntries.current = [entry({ kind: "text", runs: [run("Intro.")] }, 0), ...ENTRIES];
  await act(() => queryClient.invalidateQueries());

  await screen.findByText("Intro.");
  expect(screen.getByLabelText("Expand diagram")).toBeTruthy();
  expect(screen.getByLabelText("Collapse section Plan")).toBeTruthy();
});

test("images show from beside the document or the web, and fold away; a removed or missing one is named instead", async () => {
  const getSize = jest.spyOn(Image, "getSize").mockImplementation((_uri, success) => success(40, 20));
  const image = (alt: string, src: string): MarkdownRun => ({ ...run(alt), href: src, image: true });
  mockEntries.current = [
    entry(
      {
        kind: "text",
        runs: [
          image("Local", "img/a%20b.png"),
          image("Remote", "https://x.test/b.png"),
          { ...image("Old", "img/old.png"), change: "removed" },
        ],
      },
      0,
    ),
    entry({ kind: "text", runs: [image("Gone", "img/missing.png")] }, 2),
  ];
  renderPanel();

  const local = await screen.findByLabelText("Local");
  expect(local.props.source).toEqual({ uri: "data:image/png;base64,AQID" });
  expect(screen.getByLabelText("Remote").props.source).toEqual({ uri: "https://x.test/b.png" });
  expect(screen.queryByLabelText("Old")).toBeNull();
  expect(screen.getByText("(image: Old)")).toBeTruthy();
  expect(await screen.findByText("Image Gone: No such file")).toBeTruthy();
  expect(mockImages).toEqual(["/repo/docs/img/a b.png", "/repo/docs/img/missing.png"]);

  fireEvent.press(screen.getByLabelText("Collapse images"));

  expect(screen.getByText("2 images")).toBeTruthy();
  expect(screen.queryByLabelText("Local")).toBeNull();
  getSize.mockRestore();
});

test("with web images off, a web image loads only once tapped, and a local one as usual", async () => {
  mockWebImages.current = false;
  const getSize = jest.spyOn(Image, "getSize").mockImplementation((_uri, success) => success(40, 20));
  const image = (alt: string, src: string): MarkdownRun => ({ ...run(alt), href: src, image: true });
  mockEntries.current = [entry({ kind: "text", runs: [image("Local", "a.png"), image("Remote", "https://x.test/b.png")] }, 0)];
  renderPanel();

  expect(await screen.findByLabelText("Local")).toBeTruthy();
  expect(screen.getByText("Load image Remote from x.test")).toBeTruthy();
  expect(screen.queryByLabelText("Remote")).toBeNull();
  expect(getSize.mock.calls.map(([uri]) => uri)).not.toContain("https://x.test/b.png");

  fireEvent.press(screen.getByLabelText("Load image Remote"));

  expect(screen.getByLabelText("Remote").props.source).toEqual({ uri: "https://x.test/b.png" });
  getSize.mockRestore();
});

test("the find action opens a bar that marks every match, steps through them, and clears them on close", async () => {
  mockEntries.current = [
    entry({ kind: "text", runs: [run("Ship it, "), { ...run("ship"), strong: true }, run(" fast.")] }, 0),
    entry({ kind: "code", language: null, lines: [{ text: "ship()", change: null, tokens: null, line: 2 }] }, 2),
  ];
  renderPanel();
  await screen.findByText("ship");

  runAction("find");
  fireEvent.changeText(screen.getByLabelText("Find in document"), "SHIP");

  expect(screen.getByText("1 of 3")).toBeTruthy();
  expect(matchFills()).toEqual([CURRENT, OTHER, OTHER]);

  fireEvent(screen.getByLabelText("Find in document"), "submitEditing");
  expect(screen.getByText("2 of 3")).toBeTruthy();
  expect(matchFills()).toEqual([OTHER, CURRENT, OTHER]);

  fireEvent.press(screen.getByLabelText("Previous match"));
  fireEvent.press(screen.getByLabelText("Previous match"));
  expect(screen.getByText("3 of 3")).toBeTruthy();

  fireEvent(screen.getByLabelText("Find in document"), "keyPress", { nativeEvent: { key: "Escape" } });
  expect(screen.queryByLabelText("Find in document")).toBeNull();
  expect(matchFills()).toEqual([]);
});

test("on a touchscreen the toolbar always shows, with Find; with a mouse it waits for a comment or a link followed", async () => {
  renderPanel();

  fireEvent.press(await screen.findByLabelText("Find"));

  expect(screen.getByLabelText("Find in document")).toBeTruthy();
  expect(screen.getByText(/plan\.md/)).toBeTruthy();

  screen.unmount();
  mockMouse.current = true;
  renderPanel();

  await screen.findByText("Ship it.");
  expect(screen.queryByLabelText("Find")).toBeNull();
  expect(screen.queryByText(/plan\.md/)).toBeNull();
});

test("the current match opens the folds hiding it, which close again once find moves on", async () => {
  mockEntries.current = [
    entry({ kind: "heading", depth: 1, runs: [run("Plan")] }, 0),
    entry({ kind: "text", runs: [run("Needle here.")] }, 2),
    entry({ kind: "heading", depth: 1, runs: [run("Other")] }, 4),
    entry({ kind: "text", runs: [run("A needle outside.")] }, 6),
  ];
  renderPanel();
  fireEvent.press(await screen.findByLabelText("Collapse section Plan"));
  expect(screen.queryByText("Needle")).toBeNull();

  runAction("find");
  fireEvent.changeText(screen.getByLabelText("Find in document"), "needle");

  expect(screen.getByText("Needle")).toBeTruthy();
  expect(screen.getByLabelText("Collapse section Plan")).toBeTruthy();

  fireEvent.press(screen.getByLabelText("Next match"));

  expect(screen.queryByText("Needle")).toBeNull();
  expect(screen.getByLabelText("Expand section Plan")).toBeTruthy();

  fireEvent.changeText(screen.getByLabelText("Find in document"), "plan");

  expect(screen.getByText("1 of 1")).toBeTruthy();
  expect(screen.getByLabelText("Expand section Plan")).toBeTruthy();
});

test("matches mark the text they're in, even after characters whose lowercase is longer", async () => {
  mockEntries.current = [entry({ kind: "text", runs: [run("İstanbul ships.")] }, 0)];
  renderPanel();
  await screen.findByText("İstanbul ships.");

  runAction("find");
  fireEvent.changeText(screen.getByLabelText("Find in document"), "SHIP");

  expect(screen.getByText("ship")).toBeTruthy();
});

test("links take Paseo's link color, without an underline", async () => {
  renderPanel();

  const link = await screen.findByText("Next");
  const style = StyleSheet.flatten(link.props.style);
  expect(style.color).toBe("#4d79ff");
  expect(style.textDecorationLine).toBeUndefined();
  expect(link.props.dataSet).toEqual({ reviewlink: "" });
});

test("inline code is set smaller than the text around it, as Paseo sets it", async () => {
  mockEntries.current = [
    entry({ kind: "heading", depth: 1, runs: [{ ...run("title()"), code: true }] }, 0),
    entry({ kind: "text", runs: [run("Call "), { ...run("ship()"), code: true }] }, 2),
  ];
  renderPanel();

  expect(StyleSheet.flatten((await screen.findByText("ship()")).props.style).fontSize).toBe(12);
  expect(StyleSheet.flatten(screen.getByText("title()").props.style).fontSize).toBe(19);
});

test("text follows the sizes set in Paseo's appearance settings", async () => {
  mockEntries.current = [
    entry({ kind: "heading", depth: 1, runs: [{ ...run("title()"), code: true }] }, 0),
    entry({ kind: "text", runs: [run("Call "), { ...run("ship()"), code: true }] }, 2),
  ];
  const sizes = { sm: 14, base: 16, lg: 18, xl: 20, "2xl": 22, "3xl": 24, "4xl": 28, content: 20, code: 16 };
  renderPanel({ ...theme, fontSize: sizes });

  const size = (node: { props: { style: StyleProp<TextStyle> } }) => StyleSheet.flatten(node.props.style)?.fontSize;
  expect(size(await screen.findByText("title()"))).toBe(26);
  expect(size(screen.getByText("ship()"))).toBe(16);
});

function entry(block: MarkdownEntry["block"], line: number): MarkdownEntry {
  return { change: "same", quote: 0, list: null, block, lines: { side: "new", start: line, end: line } };
}

function run(text: string): MarkdownRun {
  return { text, strong: false, em: false, code: false, strike: false, href: null, image: false, change: null };
}

const CURRENT = "#aaaa00";
const OTHER = "rgba(170, 170, 0, 0.35)";

/** The fills of the find marks, in document order. */
function matchFills(): unknown[] {
  const root = screen.UNSAFE_root;
  return root
    .findAll((node: typeof root) => node.type === "Text" && typeof node.props.children === "string")
    .map((node: typeof root): unknown => StyleSheet.flatten(node.props.style)?.backgroundColor)
    .filter((fill: unknown) => fill === CURRENT || fill === OTHER);
}

/** The fill of the table cell holding `text`, its first appearance. */
function cellFill(text: string): unknown {
  return cellFills(text)[0];
}

/** The fills of the table cells holding `text`, in order; null where it's outside a cell. */
function cellFills(text: string): unknown[] {
  return screen.getAllByText(text).map((found) => {
    let node: typeof found | null = found;
    while (node != null) {
      const style = StyleSheet.flatten(node.props.style);
      if (node.type === "View" && style?.paddingHorizontal === 8) return style.backgroundColor;
      node = node.parent;
    }
    return null;
  });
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
