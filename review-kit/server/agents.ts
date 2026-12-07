import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import { isEdit, rangeDescription, rangeLabel } from "../shared/comments";
import { failed, messageOf } from "../shared/errors";
import type { AgentChoice, DraftComment, Reviewer, submitRpc } from "../shared/protocol";
import type { ReviewStates } from "./review-state";
import type { Target } from "./slots";
import { applySuggestions, outdatedComments } from "./suggestions";

type Paseo = PluginHandlerContext["paseo"];

const DEFAULT_MESSAGE = "Please address these review comments.";
const OUTDATED_NOTE =
  "written against an older version of the file; its lines have changed or moved since, so go by the quoted code, not the line numbers";
const NEW_AGENT_TITLE = "Address review comments";

export async function workspaceAgents(paseo: Paseo, workspaceId: string): Promise<AgentChoice[]> {
  const { entries } = await paseo.agents.list();
  return entries
    .map(({ agent }) => agent)
    .filter(
      (agent) =>
        agent.workspaceId === workspaceId && agent.archivedAt == null && agent.labels["review-assist"] == null,
    )
    .sort((a, b) => (b.lastUserMessageAt ?? b.updatedAt).localeCompare(a.lastUserMessageAt ?? a.updatedAt))
    .map(({ id, title, provider, status }) => ({ id, title, provider, status }));
}

/**
 * Makes the suggested edits, then sends the rest of the comments; either way, drops what it handled.
 * `rootOf` is the directory a target's comment paths are relative to.
 */
export async function submitReview(
  paseo: Paseo,
  states: ReviewStates,
  { commentIds, reviewer, ...input }: RpcInput<typeof submitRpc>,
  rootOf: (directory: string) => Promise<string>,
): Promise<RpcOutput<typeof submitRpc>> {
  const comments = (await states.read(input)).comments.filter(({ id }) => commentIds.includes(id));
  if (comments.length === 0) return failed("These comments were already sent or deleted.");
  if (reviewer == null && !comments.every(isEdit)) return failed("Pick an agent for the comments.");
  try {
    const root = await rootOf(input.directory);
    const { applied, rest } = await applySuggestions(root, comments);
    // The edits are on disk now: a failed send below must leave only the rest, renumbered, to retry.
    await states.apply(input, { kind: "comments", remove: applied.map(({ id }) => id), save: rest });
    if (reviewer != null && rest.length > 0) {
      const outdated = await outdatedComments(root, rest);
      await sendReview(paseo, { ...input, reviewer, comments: rest, applied, outdated }).catch((error: unknown) => {
        const made = applied.length === 0 ? "" : `Made the suggested ${applied.length === 1 ? "edit" : "edits"}, but sending failed: `;
        throw new Error(`${made}${messageOf(error)}`);
      });
    }
  } catch (error) {
    return failed(error);
  }
  return { status: "sent", state: await states.apply(input, { kind: "comments", remove: commentIds, save: [] }) };
}

/** As Paseo's own Changes panel sends them, so the agent reads them the same way. */
export async function sendReview(
  paseo: Paseo,
  input: Target & {
    reviewer: Reviewer;
    baseRef: string;
    message: string;
    comments: readonly DraftComment[];
    /** Suggestions already written to the working tree, named so the agent keeps them. */
    applied?: readonly DraftComment[];
    /** Ids of the comments whose lines have changed or moved since they were written. */
    outdated?: ReadonlySet<string>;
  },
): Promise<void> {
  const outdated = input.outdated ?? new Set<string>();
  // Chat history keeps only the text, not attachments, so the comments go in both.
  const listed = input.comments.map(
    (comment) =>
      `- ${where(comment)}${outdated.has(comment.id) ? ` (${OUTDATED_NOTE})` : ""}: ${comment.body.replaceAll("\n", "\n  ")}`,
  );
  const applied = input.applied ?? [];
  const edits = applied.length === 0 ? [] : ["", "I've already made these edits myself:", ...applied.map((comment) => `- ${where(comment)}`)];
  const text = [input.message.trim() || DEFAULT_MESSAGE, "", ...listed, ...edits].join("\n");
  const attachment = {
    type: "review" as const,
    mimeType: "application/paseo-review" as const,
    cwd: input.directory,
    mode: input.mode.kind === "branch" ? ("base" as const) : ("uncommitted" as const),
    baseRef: input.mode.kind === "branch" ? input.baseRef : null,
    comments: input.comments.map((comment) => ({
      filePath: comment.filePath,
      side: comment.side,
      lineNumber: comment.lineNumber,
      body: outdated.has(comment.id) ? `(${OUTDATED_NOTE}.) ${anchoredBody(comment)}` : anchoredBody(comment),
      context: comment.context,
    })),
  };
  const { reviewer } = input;
  if (reviewer.kind === "agent") {
    await paseo.agents.ref(reviewer.id).send(text, { activeTurnBehavior: "steer", attachments: [attachment] });
    return;
  }
  await paseo.workspaces.ref(reviewer.workspaceId).agents.create({
    config: {
      provider: reviewer.model,
      ...(reviewer.modeId == null ? {} : { modeId: reviewer.modeId }),
      ...(reviewer.thinkingOptionId == null ? {} : { thinkingOptionId: reviewer.thinkingOptionId }),
    },
    title: NEW_AGENT_TITLE,
    prompt: text,
    attachments: [attachment],
  });
}

function where(comment: DraftComment): string {
  const at = comment.excerpt == null ? "" : `, on ${quoted(comment.excerpt)}`;
  return `${comment.filePath} ${rangeDescription(comment).toLowerCase()}${at}`;
}

/** The attachment anchors one line, so the body says which lines, and which text in them, it's about. */
function anchoredBody(comment: DraftComment): string {
  const range = comment.startLine === comment.lineNumber ? null : rangeLabel(comment);
  const excerpt = comment.excerpt == null ? null : `on ${quoted(comment.excerpt)}`;
  const anchor = [range, excerpt].filter((part) => part != null).join(", ");
  return anchor === "" ? comment.body : `${anchor[0].toUpperCase()}${anchor.slice(1)}: ${comment.body}`;
}

function quoted(text: string): string {
  return JSON.stringify(text.replace(/\s+/g, " "));
}
