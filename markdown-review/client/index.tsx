import type { PluginClientContext } from "@getpaseo/plugin/client";
import { MarkdownSettings } from "../kit/client/markdown-settings";
import { HISTORY_SCOPE, MarkdownReviewPanel, PANEL_SCOPE } from "./panel";

export default function contribute(client: PluginClientContext): () => void {
  const cleanups = [
    client.addFilePanel({
      id: "markdown-review",
      title: "Markdown review",
      icon: "MessageSquare",
      files: { extensions: ["md", "markdown"] },
      Component: MarkdownReviewPanel,
    }),
    client.addSettingsScreen({
      id: "markdown-review",
      title: "Settings",
      icon: "MessageSquare",
      Component: MarkdownSettings,
    }),
    client.addAction({ id: "find", title: "Find in document", icon: "Search", context: "workspace" }),
    client.addAction({ id: "back", title: "Back to the previous document", icon: "ArrowLeft", context: "workspace" }),
    client.addAction({ id: "forward", title: "Forward to the next document", icon: "ArrowRight", context: "workspace" }),
    client.addKeybinding({ action: "find", combo: "Mod+F", when: { scope: PANEL_SCOPE } }),
    client.addKeybinding({ action: "back", combo: "Alt+ArrowLeft", when: { scope: HISTORY_SCOPE } }),
    client.addKeybinding({ action: "forward", combo: "Alt+ArrowRight", when: { scope: HISTORY_SCOPE } }),
  ];
  return () => {
    for (const cleanup of cleanups) cleanup();
  };
}
