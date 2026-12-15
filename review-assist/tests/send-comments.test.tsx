import { expect, jest, test } from "@jest/globals";
import type { PluginTheme } from "@getpaseo/plugin";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { MessageInput, SendComments } from "../kit/client/send-comments";
import type { SubmitComments } from "../kit/client/use-review-state";
import type { DraftComment } from "../kit/shared/protocol";

jest.mock("@getpaseo/plugin/client/ui", () => {
  const { TextInput, View } = jest.requireActual<typeof import("react-native")>("react-native");
  return {
    Icon: () => null,
    Modal: Object.assign(({ open, children }: { open: boolean; children: ReactNode }) => (open ? children : null), {
      Content: View,
    }),
    ScrollView: View,
    SettingsCard: View,
    SettingsRow: View,
    SettingsSelect: () => null,
    TextInput,
    useToast: () => ({ error: () => undefined, show: () => undefined }),
  };
});
interface MockAgent {
  ref: { kind: "agent"; key: string; hostId: string; id: string };
  hostId: string;
  workspaceId: string;
  title: string;
  provider: string;
  status: string;
  background: boolean;
  labels: Record<string, string>;
  lastActivityAt: string;
}
type AgentQuery = {
  hosts: readonly string[];
  where(agent: MockAgent): boolean;
  orderBy: readonly [keyof MockAgent, "asc" | "desc"];
};

const mockAgents: MockAgent[] = [
  mockAgent("a2", "Fixer", { provider: "codex", status: "running", lastActivityAt: "2026-10-02" }),
  mockAgent("a1", "Reviewer", { lastActivityAt: "2026-10-20" }),
  mockAgent("elsewhere", "Elsewhere", { workspaceId: "other" }),
  mockAgent("helper", "Helper", { background: true }),
  mockAgent("segmenter", "Segmenter", { labels: { "review-assist": "segment" } }),
  mockAgent("remote", "Remote", { hostId: "other-host", lastActivityAt: "2026-10-30" }),
];

function mockAgent(id: string, title: string, extra: Partial<MockAgent> = {}): MockAgent {
  const hostId = extra.hostId ?? "h";
  const ref = { kind: "agent" as const, key: `${hostId}:${id}`, hostId, id };
  return { ref, hostId, workspaceId: "w", title, provider: "claude", status: "idle", background: false, labels: {}, lastActivityAt: "2026-10-01", ...extra };
}

jest.mock("@getpaseo/plugin/client", () => ({
  useWorkspace: (id: string, select: (workspace: { hostId: string }) => unknown) => (id === "w" ? select({ hostId: "h" }) : null),
  useAgents: ({ hosts, where, orderBy: [key, direction] }: AgentQuery) =>
    mockAgents
      .filter((agent) => hosts.includes(agent.hostId) && where(agent))
      .sort((a, b) => String(a[key]).localeCompare(String(b[key])) * (direction === "desc" ? -1 : 1))
      .map(({ ref }) => ref),
  useAgent: (ref: { id: string } | string, select?: (agent: MockAgent) => unknown) => {
    const id = typeof ref === "string" ? ref : ref.id;
    const agent = mockAgents.find((candidate) => candidate.ref.id === id);
    return agent == null ? null : (select?.(agent) ?? agent);
  },
  usePaseo: () => ({
    providers: {
      waitForReady: async () => ({
        entries: [
          {
            provider: "claude",
            status: "ready",
            models: [{ id: "claude-haiku-5-5", label: "Haiku", isDefault: true, isSelectable: true }],
          },
        ],
      }),
    },
  }),
}));

const theme = {
  colors: {
    foreground: "#fff",
    foregroundMuted: "#aaa",
    border: "#333",
    surface0: "#000",
    surface1: "#111",
    surface2: "#222",
    accent: "#36f",
    accentForeground: "#fff",
  },
} as unknown as PluginTheme;

test("the message updates without waiting for the parent to pass it back", () => {
  const onChange = jest.fn();
  render(<MessageInput theme={theme} initial="draft" onChange={onChange} />);
  const input = screen.getByLabelText("Message to send with the comments");
  expect(input.props.value).toBe("draft");

  fireEvent.changeText(input, "draft speling");

  expect(input.props.value).toBe("draft speling");
  expect(onChange).toHaveBeenCalledWith("draft speling");
});

test("with agents in the workspace, the comments go to one of them or to a new agent configured for them", async () => {
  const submit = jest.fn<SubmitComments>(async () => null);
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity } } })}
    >
      <SendComments theme={theme} workspaceId="w" comments={[comment()]} submit={submit} />
    </QueryClientProvider>,
  );

  fireEvent.press(screen.getByText("1 comment"));
  await screen.findByText("Reviewer");
  expect(screen.queryByText("Elsewhere")).toBeNull();
  expect(screen.queryByText("Helper")).toBeNull();
  expect(screen.queryByText("Segmenter")).toBeNull();
  expect(screen.getAllByText(/^(Reviewer|Fixer)$/).map((node) => node.props.children)).toEqual(["Reviewer", "Fixer"]);
  fireEvent.press(screen.getByText("Send to agent"));
  await waitFor(() => expect(submit).toHaveBeenCalledWith({ reviewer: { kind: "agent", id: "a1" }, message: "" }));

  fireEvent.press(screen.getByText("1 comment"));
  fireEvent.press(await screen.findByText("New agent"));
  expect(await screen.findByLabelText(/^Model: /)).toBeTruthy();
  fireEvent.press(screen.getByText("Start agent and send"));

  await waitFor(() =>
    expect(submit).toHaveBeenLastCalledWith({
      reviewer: { kind: "new", workspaceId: "w", model: "claude/claude-haiku-5-5", modeId: null, thinkingOptionId: null },
      message: "",
    }),
  );
});

test("picking an agent after New agent sends to that agent", async () => {
  const submit = jest.fn<SubmitComments>(async () => null);
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity } } })}
    >
      <SendComments theme={theme} workspaceId="w" comments={[comment()]} submit={submit} />
    </QueryClientProvider>,
  );

  fireEvent.press(screen.getByText("1 comment"));
  fireEvent.press(await screen.findByText("New agent"));
  expect(screen.getByText("Start agent and send")).toBeTruthy();
  fireEvent.press(screen.getByText("Fixer"));
  fireEvent.press(screen.getByText("Send to agent"));

  await waitFor(() => expect(submit).toHaveBeenCalledWith({ reviewer: { kind: "agent", id: "a2" }, message: "" }));
});

test("before the host's agents arrive, sending neither picks an agent nor starts one", async () => {
  const submit = jest.fn<SubmitComments>(async () => null);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })}>
      <SendComments theme={theme} workspaceId="loading" comments={[comment()]} submit={submit} />
    </QueryClientProvider>,
  );

  fireEvent.press(screen.getByText("1 comment"));
  expect(await screen.findByText("Loading agents…")).toBeTruthy();
  fireEvent.press(screen.getByText("Start agent and send"));

  expect(submit).not.toHaveBeenCalled();
});

function comment(): DraftComment {
  return {
    id: "c1",
    filePath: "a.ts",
    side: "new",
    startLine: 1,
    lineNumber: 1,
    body: "Rename.",
    context: { hunkHeader: "", targetLine: { oldLineNumber: null, newLineNumber: 1, type: "add", content: "" }, lines: [] },
    suggestion: null,
    excerpt: null,
    createdAt: "2026-12-01T00:00:00.000Z",
  };
}
