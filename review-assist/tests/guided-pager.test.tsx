import { expect, jest, test } from "@jest/globals";
import type { PluginTheme } from "@getpaseo/plugin";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import type { ComponentProps } from "react";
import type { View as HostView } from "react-native";
import { GuidedView } from "../client/guided-view";
import { parseDiff } from "../kit/shared/diff";
import type { GuideRecord } from "../shared/protocol";
import type { ViewOptions } from "../shared/settings";

jest.mock("@getpaseo/plugin/client", () => ({
  useRpc: () => async () => ({ status: "failed", error: "offline" }),
}));
jest.mock("../shared/protocol", () => ({ HIGHLIGHT_STYLES: [] }));
jest.mock("../kit/shared/protocol", () => ({ isDeflated: () => false }));
jest.mock("../kit/shared/markdown-settings", () => ({ markdownSettings: {} }));
jest.mock("@getpaseo/plugin/client/ui", () => {
  const { createElement, forwardRef, useImperativeHandle, useRef } = jest.requireActual<typeof import("react")>("react");
  const { Text, View } = jest.requireActual<typeof import("react-native")>("react-native");
  const ScrollView = forwardRef(function ScrollView(props: object, ref) {
    const host = useRef<HostView>(null);
    useImperativeHandle(ref, () => Object.assign(host.current ?? {}, { scrollTo: () => undefined }));
    return createElement(View, { ...props, ref: host, testID: "scroll" });
  });
  return { Icon: () => null, Loading: () => null, TextInput: Text, ScrollView };
});

const theme = {
  colors: {
    surface0: "#101010",
    surface1: "#181818",
    surface2: "#202020",
    foreground: "#ffffff",
    foregroundMuted: "#aaaaaa",
    border: "#333333",
    accent: "#3794ff",
    statusSuccess: "#00ff00",
    statusDanger: "#ff0000",
  },
} as unknown as PluginTheme;

const view: ViewOptions = {
  layout: "unified",
  wrapLines: true,
  hideWhitespace: false,
  difftastic: false,
  fileList: "flat",
  paneWidth: 300,
  showPane: false,
  sections: "paged",
};

const added = (path: string): string[] => [
  `diff --git a/${path} b/${path}`,
  "new file mode 100644",
  "--- /dev/null",
  `+++ b/${path}`,
  "@@ -0,0 +1,1 @@",
  "+line",
];
const raw = [...added("a.ts"), ...added("b.ts"), ""].join("\n");
const diff = parseDiff(raw);
const record: GuideRecord = {
  diffHash: "hash",
  raw,
  base: { label: "main", sha: "base" },
  root: "/repo",
  tree: "tree",
  facts: { generated: {}, sizes: {}, lfs: [] },
  sections: [
    { id: "s1", title: "First", description: "", regions: [{ kind: "file", fileIndex: 0 }] },
    { id: "s2", title: "Second", description: "", regions: [{ kind: "file", fileIndex: 1 }] },
  ],
  model: "model",
  createdAt: "2026-12-02T00:00:00.000Z",
};

function renderGuide(
  narrow: boolean,
  sections: ViewOptions["sections"],
  onSection: (index: number) => void,
  paneShown = false,
  props: Partial<ComponentProps<typeof GuidedView>> = {},
): void {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })}>
      <GuidedView
        theme={theme}
        narrow={narrow}
        paneShown={paneShown}
        onCloseDrawer={() => undefined}
        view={{ ...view, sections }}
        onResizePane={() => undefined}
        fold={null}
        live={{ status: "loading" }}
        guide={{ job: null, record, diff }}
        guideError={null}
        generate={() => undefined}
        cancelGeneration={() => undefined}
        section={0}
        onSection={onSection}
        onScroll={() => undefined}
        stateLoaded
        viewedMarks={[]}
        setViewed={() => undefined}
        comments={{ comments: [], save: () => undefined, remove: () => undefined }}
        {...props}
      />
    </QueryClientProvider>,
  );
}

test.each([true, false])(
  "one at a time, a section has Previous and Next at its top as well as beneath it, and Mark section viewed only beneath (narrow: %s)",
  (narrow) => {
    const onSection = jest.fn();
    renderGuide(narrow, "paged", onSection);

    const nexts = screen.getAllByLabelText("Next");
    expect(nexts).toHaveLength(2);
    expect(screen.getAllByLabelText("Previous")).toHaveLength(2);
    expect(screen.getAllByLabelText("Mark section viewed")).toHaveLength(1);

    fireEvent.press(nexts[0]);
    expect(onSection).toHaveBeenCalledWith(1);
  },
);

test("in one scroll, each section's heading steps to the sections either side of it", () => {
  const onSection = jest.fn();
  renderGuide(false, "continuous", onSection);

  const previous = screen.getAllByLabelText("Previous");
  const nexts = screen.getAllByLabelText("Next");
  expect(previous).toHaveLength(2);
  expect(nexts).toHaveLength(2);
  expect(previous[0].props.accessibilityState).toEqual(expect.objectContaining({ disabled: true }));
  expect(nexts[1].props.accessibilityState).toEqual(expect.objectContaining({ disabled: true }));

  fireEvent.press(previous[1]);
  expect(onSection).toHaveBeenCalledWith(0);
});

test("a file however long starts open, cut short rather than collapsed", () => {
  const lines = Array.from({ length: 900 }, (_, i) => `+line ${i}`);
  const longRaw = ["diff --git a/long.ts b/long.ts", "new file mode 100644", "--- /dev/null", "+++ b/long.ts", "@@ -0,0 +1,900 @@", ...lines, ""].join("\n");
  const longDiff = parseDiff(longRaw);
  const [hunk] = longDiff.files[0].hunks;
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })}>
      <GuidedView
        theme={theme}
        narrow={false}
        paneShown={false}
        onCloseDrawer={() => undefined}
        view={view}
        onResizePane={() => undefined}
        fold={null}
        live={{ status: "loading" }}
        guide={{
          job: null,
          record: {
            ...record,
            raw: longRaw,
            sections: [
              {
                id: "s1",
                title: "Long",
                description: "",
                regions: [{ kind: "lines", hunkId: hunk.id, start: 0, end: hunk.lines.length - 1 }],
              },
            ],
          },
          diff: longDiff,
        }}
        guideError={null}
        generate={() => undefined}
        cancelGeneration={() => undefined}
        section={0}
        onSection={() => undefined}
        onScroll={() => undefined}
        stateLoaded
        viewedMarks={[]}
        setViewed={() => undefined}
        comments={{ comments: [], save: () => undefined, remove: () => undefined }}
      />
    </QueryClientProvider>,
  );
  expect(screen.getByLabelText("Collapse long.ts")).toBeTruthy();
});

test("a section's file caps hold as its files fold and unfold", () => {
  const addedLines = (path: string, count: number): string[] => [
    `diff --git a/${path} b/${path}`,
    "new file mode 100644",
    "--- /dev/null",
    `+++ b/${path}`,
    `@@ -0,0 +1,${count} @@`,
    ...Array.from({ length: count }, (_, i) => `+line ${i}`),
  ];
  const bigRaw = [...addedLines("read.ts", 1300), ...addedLines("made.ts", 900), ""].join("\n");
  const facts = { generated: { "made.ts": true }, sizes: {}, lfs: [] };
  const bigDiff = parseDiff(bigRaw, facts);
  const regions = bigDiff.files.flatMap((file): GuideRecord["sections"][number]["regions"] =>
    file.hunks.map((hunk) => ({ kind: "lines", hunkId: hunk.id, start: 0, end: hunk.lines.length - 1 })),
  );
  const guide = { ...record, raw: bigRaw, facts, sections: [{ id: "s1", title: "Big", description: "", regions }] };
  renderGuide(false, "paged", () => undefined, false, { guide: { job: null, record: guide, diff: bigDiff } });
  act(() => screen.getAllByTestId("scroll").at(-1)?.props.onLayout({ nativeEvent: { layout: { height: 100_000 } } }));
  const cut = /^Show (full diff|[\d,]+ more lines)/;
  expect(screen.queryByText(cut)).toBeNull();

  fireEvent.press(screen.getByLabelText("Expand made.ts"));

  expect(screen.getByLabelText("Collapse made.ts")).toBeTruthy();
  expect(screen.queryByText(cut)).toBeNull();
});

test("an analysis under way offers to cancel it", () => {
  const cancelGeneration = jest.fn();
  const job = { status: "running", agentId: null, startedAt: "2026-12-02T00:00:00.000Z" } as const;
  renderGuide(false, "paged", () => undefined, false, { guide: { job, record, diff }, cancelGeneration });

  expect(screen.getByText("Analysing changes…")).toBeTruthy();
  fireEvent.press(screen.getByLabelText("Cancel"));
  expect(cancelGeneration).toHaveBeenCalledTimes(1);
});

test("a section in the side pane folds its files away, leaving the others", () => {
  renderGuide(false, "paged", () => undefined, true);
  expect(screen.getByLabelText("Show a.ts")).toBeTruthy();

  fireEvent.press(screen.getByLabelText("Collapse section First"));
  expect(screen.queryByLabelText("Show a.ts")).toBeNull();
  expect(screen.getByLabelText("Show b.ts")).toBeTruthy();

  fireEvent.press(screen.getByLabelText("Expand section First"));
  expect(screen.getByLabelText("Show a.ts")).toBeTruthy();
});
