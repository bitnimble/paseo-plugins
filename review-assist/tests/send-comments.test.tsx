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
jest.mock("@getpaseo/plugin/client", () => ({
  useRpc: () => async () => ({
    agents: [
      { id: "a1", title: "Reviewer", provider: "claude", status: "idle", workspaceId: "w" },
      { id: "a2", title: "Fixer", provider: "codex", status: "running", workspaceId: "w" },
    ],
  }),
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
jest.mock("../kit/shared/protocol", () => ({ agentsRpc: {} }));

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
