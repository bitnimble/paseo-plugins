import type { PluginClientContext } from "@getpaseo/plugin/client";
import { View } from "react-native";
import { MarkdownSettings } from "../kit/client/markdown-settings";
import { UpdateSettings } from "../kit/client/update-settings";
import { MarkdownReviewPanel } from "./panel";

export default function contribute(client: PluginClientContext): () => void {
  const panel = client.addFilePanel({
    id: "markdown-review",
    title: "Markdown review",
    icon: "MessageSquare",
    files: { extensions: ["md", "markdown"] },
    Component: MarkdownReviewPanel,
  });
  const settings = client.addSettingsScreen({
    id: "markdown-review",
    title: "Settings",
    icon: "MessageSquare",
    Component: SettingsScreen,
  });
  return () => {
    panel();
    settings();
  };
}

function SettingsScreen() {
  return (
    <View>
      <MarkdownSettings />
      <UpdateSettings />
    </View>
  );
}
