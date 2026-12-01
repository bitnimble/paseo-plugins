import { useSettings } from "@getpaseo/plugin/client";
import { SettingsCard, SettingsSection, SettingsSwitch } from "@getpaseo/plugin/client/ui";
import { markdownSettings } from "../shared/markdown-settings";

export function MarkdownSettings() {
  const settings = useSettings(markdownSettings);
  if (settings.status !== "ready") return null;
  return (
    <SettingsSection title="Markdown">
      <SettingsCard>
        <SettingsSwitch
          label="Load web images"
          hint="Show a document's images from the web as it opens. Off, each loads only when tapped, so opening a document doesn't tell an image's server you read it."
          value={settings.values.webImages}
          disabled={settings.saving}
          error={settings.saveError}
          onValueChange={(webImages) => void settings.save({ ...settings.values, webImages }, settings.revision)}
        />
      </SettingsCard>
    </SettingsSection>
  );
}
