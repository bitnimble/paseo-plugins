import type { PluginTheme } from "@getpaseo/plugin";
import { type AgentRef, useAgent, useAgents, useWorkspace } from "@getpaseo/plugin/client";
import {
  Modal,
  SettingsCard,
  SettingsRow,
  SettingsSelect,
  TextInput,
  useToast,
} from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Text, View } from "react-native";
import { isEdit } from "../shared/comments";
import { type AgentForm, type AgentPicks, type ProviderChoice, agentForm } from "../shared/models";
import type { DraftComment, Reviewer } from "../shared/protocol";
import { Button, FieldTrigger, ToolbarTrigger } from "./controls";
import { textSize } from "./font-sizes";
import { MenuItem } from "./menu";
import { BrowserBack, ModelOptions } from "./model-menu";
import { useProviders } from "./use-providers";
import type { SubmitComments } from "./use-review-state";

const DEFAULT_PICKS: AgentPicks = { model: null, mode: null, thinking: null };

type Target = { readonly kind: "agent"; readonly id: string; readonly auto?: boolean } | { readonly kind: "new" };

export function SendComments({
  theme,
  workspaceId,
  comments,
  submit,
}: {
  theme: PluginTheme;
  workspaceId: string;
  comments: readonly DraftComment[];
  submit: SubmitComments;
}) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  // Null until the host's state arrives, when no agents doesn't yet mean there are none.
  const hostId = useWorkspace(workspaceId, (workspace) => workspace.hostId);
  const choices = useAgents({
    hosts: hostId == null ? [] : [hostId],
    where: (agent) => agent.workspaceId === workspaceId && !agent.background && agent.labels["review-assist"] == null,
    orderBy: ["lastActivityAt", "desc"],
  });
  const [picked, setPicked] = useState<Target | null>(null);
  const startsAgent = (hostId != null && choices.length === 0) || picked?.kind === "new";
  const providers = useProviders(open && startsAgent);
  const [picks, setPicks] = useState(DEFAULT_PICKS);
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const count = comments.length;
  const summary = `${count} ${count === 1 ? "comment" : "comments"}`;
  const edits = comments.filter(isEdit).length;
  const onlyEdits = edits === count;
  const chosen =
    startsAgent || hostId == null
      ? null
    : (choices.find(({ id }) => picked?.kind === "agent" && id === picked.id) ?? choices[0] ?? null);
  const form = agentForm(providers.data?.entries ?? [], picks);
  const reviewer = pickReviewer(chosen, startsAgent ? form : null, workspaceId);

  const send = async (to: Reviewer | null, done: string): Promise<void> => {
    setSending(true);
    const failure = await submit({ reviewer: to, message });
    setSending(false);
    if (failure != null) {
      toast.error(failure);
      return;
    }
    toast.show(done, { variant: "success" });
    setMessage("");
    setOpen(false);
  };

  if (onlyEdits) {
    const label = `Make ${count} suggested ${count === 1 ? "edit" : "edits"}`;
    return (
      <ToolbarTrigger
        theme={theme}
        label={label}
        icon="FilePen"
        onPress={() => {
          if (!sending) void send(null, `Made ${count === 1 ? "the suggested edit" : `${count} suggested edits`}`);
        }}
      />
    );
  }

  return (
    <>
      <ToolbarTrigger
        theme={theme}
        label={summary}
        icon="MessageSquare"
        onPress={() => {
          // The list reorders as agents work; without a pick the default would follow it while open.
          if ((picked == null || (picked.kind === "agent" && picked.auto === true)) && choices[0] != null) {
            setPicked({ kind: "agent", id: choices[0].id, auto: true });
          }
          setOpen(true);
        }}
      />
      <Modal title={`Send ${summary}`} open={open} onOpenChange={setOpen}>
        <Modal.Content>
          <View style={{ gap: 2 }}>
            {hostId == null ? (
              <Text style={mutedText(theme)}>Loading agents…</Text>
            ) : choices.length === 0 ? (
              <NewAgent
                theme={theme}
                intro="No agent session is available in this workspace. Submitting comments will start a new agent with the review comments."
                form={form}
                picks={picks}
                onPicks={setPicks}
                loading={providers.isPending}
              />
            ) : (
              <>
                {choices.map((agent) => (
                  <AgentItem
                    key={agent.key}
                    theme={theme}
                    agent={agent}
                    checked={agent.id === chosen?.id}
                    onPress={() => setPicked({ kind: "agent", id: agent.id })}
                  />
                ))}
                <MenuItem
                  theme={theme}
                  label="New agent"
                  hint="Start one with the comments"
                  checked={startsAgent}
                  onPress={() => setPicked({ kind: "new" })}
                />
                {startsAgent ? (
                  <NewAgent theme={theme} intro={null} form={form} picks={picks} onPicks={setPicks} loading={providers.isPending} />
                ) : null}
              </>
            )}
          </View>
          <MessageInput theme={theme} initial={message} onChange={setMessage} />
          <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
            <Button theme={theme} variant="ghost" label="Cancel" onPress={() => setOpen(false)} />
            {chosen == null ? (
              <Button
                theme={theme}
                variant="default"
                icon="Send"
                label={sending ? "Sending…" : "Start agent and send"}
                disabled={reviewer == null || sending}
                onPress={() => {
                  if (reviewer != null) void send(reviewer, `Sent ${summary} to a new agent`);
                }}
              />
            ) : (
              <SendToAgent
                theme={theme}
                agent={chosen}
                sending={sending}
                onSend={(title) => send({ kind: "agent", id: chosen.id }, `Sent ${summary} to ${title ?? "the agent"}`)}
              />
            )}
          </View>
        </Modal.Content>
      </Modal>
    </>
  );
}

export function MessageInput({
  theme,
  initial,
  onChange,
}: {
  theme: PluginTheme;
  initial: string;
  onChange(message: string): void;
}) {
  // Local, not the parent's: the sheet's portal delivers parent props a commit late, so TextInput
  // would rewrite the native text with the stale value on every key, which kills Gboard autocorrect.
  const [value, setValue] = useState(initial);
  return (
    <TextInput
      accessibilityLabel="Message to send with the comments"
      multiline
      autoCorrect
      value={value}
      onChangeText={(text) => {
        setValue(text);
        onChange(text);
      }}
      placeholder="Add a message (optional)"
      placeholderTextColor={theme.colors.foregroundMuted}
      style={{
        minHeight: 72,
        padding: 10,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: theme.colors.border,
        color: theme.colors.foreground,
        ...textSize(theme, "base"),
        textAlignVertical: "top",
      }}
    />
  );
}

function AgentItem({
  theme,
  agent,
  checked,
  onPress,
}: {
  theme: PluginTheme;
  agent: AgentRef;
  checked: boolean;
  onPress(): void;
}) {
  const snapshot = useAgent(agent);
  return (
    <MenuItem
      theme={theme}
      label={snapshot?.title ?? "Untitled agent"}
      hint={snapshot == null ? undefined : `${snapshot.provider} · ${snapshot.status}`}
      checked={checked}
      onPress={onPress}
    />
  );
}

function SendToAgent({
  theme,
  agent,
  sending,
  onSend,
}: {
  theme: PluginTheme;
  agent: AgentRef;
  sending: boolean;
  onSend(title: string | null): void;
}) {
  const title = useAgent(agent, (snapshot) => snapshot.title);
  return (
    <Button
      theme={theme}
      variant="default"
      icon="Send"
      label={sending ? "Sending…" : "Send to agent"}
      disabled={sending}
      onPress={() => onSend(title)}
    />
  );
}

function pickReviewer(chosen: AgentRef | null, newAgent: AgentForm | null, workspaceId: string): Reviewer | null {
  if (chosen != null) return { kind: "agent", id: chosen.id };
  if (newAgent?.config == null) return null;
  return { kind: "new", workspaceId, ...newAgent.config };
}

const mutedText = (theme: PluginTheme) => ({ ...textSize(theme, "base"), color: theme.colors.foregroundMuted });

function NewAgent({
  theme,
  intro,
  form,
  picks,
  onPicks,
  loading,
}: {
  theme: PluginTheme;
  intro: string | null;
  form: AgentForm;
  picks: AgentPicks;
  onPicks(picks: AgentPicks): void;
  loading: boolean;
}) {
  const [browsing, setBrowsing] = useState(false);
  const muted = mutedText(theme);
  if (form.config == null) {
    return <Text style={muted}>{loading ? "Finding the available models…" : "No agent provider is ready."}</Text>;
  }
  const model = form.config.model;
  if (browsing) {
    return (
      <ModelBrowser
        theme={theme}
        providers={form.providers}
        value={model}
        onPick={(picked) => {
          onPicks({ ...picks, model: picked });
          setBrowsing(false);
        }}
        onClose={() => setBrowsing(false)}
      />
    );
  }
  const modelLabel = form.choice?.label ?? model;
  const options = (items: AgentForm["modes"]): { value: string; label: string }[] =>
    items.map(({ id, label }) => ({ value: id, label }));
  return (
    <>
      {intro == null ? null : <Text style={muted}>{intro}</Text>}
      <SettingsCard>
        <SettingsRow label="Model">
          <FieldTrigger
            theme={theme}
            label={modelLabel}
            accessibilityLabel={`Model: ${modelLabel}`}
            chevron="ChevronRight"
            onPress={() => setBrowsing(true)}
          />
        </SettingsRow>
        {form.config.modeId == null ? null : (
          <SettingsSelect
            label="Mode"
            value={form.config.modeId}
            options={options(form.modes)}
            onValueChange={(mode) => onPicks({ ...picks, mode })}
          />
        )}
        {form.config.thinkingOptionId == null ? null : (
          <SettingsSelect
            label="Thinking"
            value={form.config.thinkingOptionId}
            options={options(form.thinking)}
            onValueChange={(thinking) => onPicks({ ...picks, thinking })}
          />
        )}
      </SettingsCard>
    </>
  );
}

function ModelBrowser({
  theme,
  providers,
  value,
  onPick,
  onClose,
}: {
  theme: PluginTheme;
  providers: readonly ProviderChoice[];
  value: string;
  onPick(value: string): void;
  onClose(): void;
}) {
  const only = providers.length === 1 ? providers[0].provider : null;
  const [opened, setOpened] = useState(
    () => only ?? providers.find(({ models }) => models.some((model) => model.value === value))?.provider ?? null,
  );
  const provider = providers.find((choice) => choice.provider === opened) ?? null;
  const title = provider?.label ?? "Choose a provider";
  const leavesBrowser = provider == null || only != null;
  return (
    <View style={{ borderRadius: 8, borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.surface1 }}>
      <BrowserBack
        theme={theme}
        title={title}
        accessibilityLabel={leavesBrowser ? "Back to the agent options" : "Back to the providers"}
        onPress={leavesBrowser ? onClose : () => setOpened(null)}
      />
      <ModelOptions
        theme={theme}
        providers={providers}
        opened={provider}
        value={value}
        onOpen={setOpened}
        onPick={onPick}
      />
    </View>
  );
}
