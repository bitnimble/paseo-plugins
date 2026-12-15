import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import type { PluginTheme } from "@getpaseo/plugin";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { useState } from "react";
import type { View as HostView } from "react-native";
import { codeMetrics, fileHeaderHeight } from "../client/diff-styles";
import { FullView } from "../client/full-view";
import { GuidedView } from "../client/guided-view";
import { type GuidedPlace, withGuidedScroll } from "../client/scroll-anchor";
import { blockLines, fullBlocks } from "../kit/shared/blocks";
import { type ParsedDiff, parseDiff } from "../kit/shared/diff";
import { guideBlocks } from "../shared/guide";
import type { GuideRecord } from "../shared/protocol";
import type { ViewOptions } from "../shared/settings";

const mockScrollTo = jest.fn();
jest.mock("@getpaseo/plugin/client", () => ({
  useRpc: () => async () => ({ status: "failed", error: "offline" }),
}));
jest.mock("../shared/protocol", () => ({ HIGHLIGHT_STYLES: [] }));
jest.mock("../kit/shared/protocol", () => ({ isDeflated: () => false }));
jest.mock("../kit/shared/markdown-settings", () => ({ markdownSettings: {} }));
jest.mock("@getpaseo/plugin/client/ui", () => {
  const { createElement, forwardRef, useImperativeHandle, useRef } = jest.requireActual<typeof import("react")>("react");
  const { Text, View } = jest.requireActual<typeof import("react-native")>("react-native");
  return {
    Icon: () => null,
    Loading: () => null,
    TextInput: Text,
    ScrollView: forwardRef(function ScrollView(props: { onScroll?: (event: object) => void }, ref) {
      const latest = useRef(props);
      latest.current = props;
      const host = useRef<HostView>(null);
      useImperativeHandle(ref, () =>
        Object.assign(host.current ?? {}, {
          scrollTo: ({ y }: { y: number }) => {
            mockScrollTo(y);
            latest.current.onScroll?.({ nativeEvent: { contentOffset: { y } } });
          },
        }),
      );
      return createElement(View, { ...props, ref: host, testID: "scroll" });
    }),
  };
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

const added = (path: string, count: number): string[] => [
  `diff --git a/${path} b/${path}`,
  "new file mode 100644",
  "--- /dev/null",
  `+++ b/${path}`,
  `@@ -0,0 +1,${count} @@`,
  ...Array.from({ length: count }, (_, i) => `+line ${i}`),
];
const diff = parseDiff([...added("a.ts", 10), ...added("b.ts", 60), ""].join("\n"));
const { lineHeight } = codeMetrics(theme);
const headerHeight = fileHeaderHeight(theme);
const secondTop = headerHeight + blockLines(fullBlocks(diff)[0]) * lineHeight;

beforeEach(() => {
  jest.useFakeTimers();
  mockScrollTo.mockClear();
});

afterEach(() => {
  jest.useRealTimers();
});

function renderWide(onScroll: (anchor: object) => void): void {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })}>
      <FullView
        theme={theme}
        narrow={false}
        paneShown={false}
        onCloseDrawer={() => undefined}
        view={view}
        onResizePane={() => undefined}
        fold={null}
        diff={diff}
        source={{ root: "/repo", tree: "tree", base: "base" }}
        scroll={{ path: "b.ts", within: 40 }}
        onScroll={onScroll}
        stateLoaded
        comments={{ comments: [], save: () => undefined, remove: () => undefined }}
      />
    </QueryClientProvider>,
  );
}

function PagedGuide({ record, diff, initial }: { record: GuideRecord; diff: ParsedDiff; initial?: GuidedPlace }) {
  const [place, setPlace] = useState<GuidedPlace>(initial ?? { section: 0 });
  return (
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })}>
      <GuidedView
        theme={theme}
        narrow={false}
        paneShown
        onCloseDrawer={() => undefined}
        view={view}
        onResizePane={() => undefined}
        fold={null}
        live={{ status: "loading" }}
        guide={{ job: null, record, diff }}
        guideError={null}
        generate={() => undefined}
        cancelGeneration={() => undefined}
        section={place.section}
        onSection={(section) => setPlace((current) => ({ ...current, section }))}
        scroll={place.scrollGuided}
        sectionScrolls={place.scrollSections}
        onScroll={(anchor) => setPlace((current) => withGuidedScroll(current, anchor, false))}
        stateLoaded
        viewedMarks={[]}
        setViewed={() => undefined}
        comments={{ comments: [], save: () => undefined, remove: () => undefined }}
      />
    </QueryClientProvider>
  );
}

test("a file picked from another section of a paged guide opens that section scrolled to the file", () => {
  const raw = [...added("a.ts", 10), ...added("b.ts", 10), ...added("c.ts", 60), ""].join("\n");
  const parsed = parseDiff(raw);
  const linesOf = (fileIndex: number): GuideRecord["sections"][number]["regions"] =>
    parsed.files[fileIndex].hunks.map((hunk) => ({ kind: "lines", hunkId: hunk.id, start: 0, end: hunk.lines.length - 1 }));
  const record: GuideRecord = {
    diffHash: "hash",
    raw,
    base: { label: "main", sha: "base" },
    root: "/repo",
    tree: "tree",
    facts: { generated: {}, sizes: {}, lfs: [] },
    sections: [
      { id: "s1", title: "First", description: "", regions: linesOf(0) },
      { id: "s2", title: "Second", description: "", regions: [...linesOf(1), ...linesOf(2)] },
    ],
    model: "model",
    createdAt: "2026-12-02T00:00:00.000Z",
  };
  const layOutList = (): void => {
    act(() => screen.getAllByTestId("scroll").at(-1)?.props.onLayout({ nativeEvent: { layout: { height: 400 } } }));
  };
  render(<PagedGuide record={record} diff={parsed} />);
  layOutList();
  act(() => jest.advanceTimersByTime(3_000));

  fireEvent.press(screen.getByLabelText("Show c.ts"));
  layOutList();
  act(() => jest.advanceTimersByTime(3_000));
  const cTop = headerHeight + blockLines(guideBlocks(parsed, record.sections)[1][0]) * lineHeight;
  expect(mockScrollTo).toHaveBeenLastCalledWith(cTop);
});

test("paging away from a section and back returns to where it was scrolled", () => {
  const raw = [...added("a.ts", 10), ...added("b.ts", 10), ...added("c.ts", 60), ""].join("\n");
  const parsed = parseDiff(raw);
  const linesOf = (fileIndex: number): GuideRecord["sections"][number]["regions"] =>
    parsed.files[fileIndex].hunks.map((hunk) => ({ kind: "lines", hunkId: hunk.id, start: 0, end: hunk.lines.length - 1 }));
  const record: GuideRecord = {
    diffHash: "hash",
    raw,
    base: { label: "main", sha: "base" },
    root: "/repo",
    tree: "tree",
    facts: { generated: {}, sizes: {}, lfs: [] },
    sections: [
      { id: "s1", title: "First", description: "", regions: [...linesOf(0), ...linesOf(2)] },
      { id: "s2", title: "Second", description: "", regions: linesOf(1) },
    ],
    model: "model",
    createdAt: "2026-12-02T00:00:00.000Z",
  };
  const list = () => screen.getAllByTestId("scroll").at(-1);
  const settle = (): void => {
    act(() => list()?.props.onLayout({ nativeEvent: { layout: { height: 400 } } }));
    act(() => jest.advanceTimersByTime(3_000));
  };
  render(<PagedGuide record={record} diff={parsed} />);
  settle();
  const cTop = headerHeight + blockLines(guideBlocks(parsed, record.sections)[0][0]) * lineHeight;
  act(() => list()?.props.onScroll({ nativeEvent: { contentOffset: { y: cTop + 30 } } }));

  fireEvent.press(screen.getAllByLabelText("Next")[0]);
  act(() => list()?.props.onLayout({ nativeEvent: { layout: { height: 400 } } }));
  act(() => list()?.props.onScroll({ nativeEvent: { contentOffset: { y: 5 } } }));
  settle();
  mockScrollTo.mockClear();
  fireEvent.press(screen.getAllByLabelText("Previous")[0]);
  settle();

  expect(mockScrollTo).toHaveBeenLastCalledWith(cTop + 30);
});

test("a regenerated guide opens at the top, not at the old guide's place", () => {
  const raw = [...added("a.ts", 10), ...added("c.ts", 60), ""].join("\n");
  const parsed = parseDiff(raw);
  const regions = parsed.files.flatMap((file): GuideRecord["sections"][number]["regions"] =>
    file.hunks.map((hunk) => ({ kind: "lines", hunkId: hunk.id, start: 0, end: hunk.lines.length - 1 })),
  );
  const record: GuideRecord = {
    diffHash: "hash",
    raw,
    base: { label: "main", sha: "base" },
    root: "/repo",
    tree: "tree",
    facts: { generated: {}, sizes: {}, lfs: [] },
    sections: [{ id: "s1", title: "First", description: "", regions }],
    model: "model",
    createdAt: "2026-12-02T00:00:00.000Z",
  };
  const old = { guide: "2026-12-01T00:00:00.000Z", section: 0, path: "c.ts", within: 30 };
  render(<PagedGuide record={record} diff={parsed} initial={{ section: 0, scrollGuided: old }} />);
  act(() => screen.getAllByTestId("scroll").at(-1)?.props.onLayout({ nativeEvent: { layout: { height: 400 } } }));
  act(() => jest.advanceTimersByTime(3_000));

  const cTop = headerHeight + blockLines(guideBlocks(parsed, record.sections)[0][0]) * lineHeight;
  expect(mockScrollTo).not.toHaveBeenCalledWith(cTop + 30);
});

test("a regenerated guide keeps none of the old guide's section places", () => {
  const anchor = (guide: string, section: number) => ({ guide, section, path: "a.ts", within: 10 });
  const start: GuidedPlace = { section: 0 };
  const old = withGuidedScroll(withGuidedScroll(start, anchor("old", 0), false), anchor("old", 1), false);
  expect(Object.keys(old.scrollSections ?? {})).toEqual(["old:0", "old:1"]);

  const fresh = withGuidedScroll(old, anchor("new", 1), false);
  expect(fresh.scrollSections).toEqual({ "new:1": anchor("new", 1) });
});

test("a wide full diff mounts back at the saved place within its file, and saves where it is scrolled to", () => {
  const onScroll = jest.fn();
  renderWide(onScroll);
  act(() => screen.getByTestId("scroll").props.onLayout({ nativeEvent: { layout: { height: 400 } } }));
  act(() => jest.advanceTimersByTime(3_000));
  expect(mockScrollTo).toHaveBeenLastCalledWith(secondTop + 40);

  act(() => {
    screen.getByTestId("scroll").props.onScroll({ nativeEvent: { contentOffset: { y: secondTop + 90 } } });
    jest.advanceTimersByTime(1_000);
  });
  expect(onScroll).toHaveBeenLastCalledWith({ path: "b.ts", within: 90 });
});
