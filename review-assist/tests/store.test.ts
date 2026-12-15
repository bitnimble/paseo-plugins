import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import { ReviewStates } from "../kit/server/review-state";
import { type DraftComment, UNCOMMITTED_MODE } from "../kit/shared/protocol";
import { GuideStore } from "../server/store";
import type { ReviewSettings } from "../shared/settings";
import { freshRepo, gitIn, removeScratch, scratchDirectory, writeIn } from "./repo";

after(removeScratch);

const target = (directory: string) => ({ directory, mode: UNCOMMITTED_MODE });

function repoWithChanges(): string {
  const dir = freshRepo();
  writeIn(dir, "app.ts", "one\ntwo\nthree\n");
  gitIn(dir, "add", "-A");
  gitIn(dir, "commit", "-q", "-m", "base");
  writeIn(dir, "app.ts", "one\nTWO\nthree\n");
  writeIn(dir, "notes.md", "new\n");
  return dir;
}

const READY_ENTRIES = [
  { provider: "fake", status: "ready", models: [{ id: "model", label: "Model", isDefault: true }] },
];

/** An answer that never comes: the agent runs until stopped. */
const HANGS = "\u0000hangs";

function fakePaseo(
  answer: string | ((model: string) => string),
  waitForReady: () => Promise<{ entries: readonly unknown[] }> = async () => ({ entries: READY_ENTRIES }),
) {
  const calls = { prompts: [] as string[], providers: [] as string[], archived: 0 };
  const archive = async () => {
    calls.archived++;
    return { archivedAt: new Date().toISOString() };
  };
  const paseo = {
    providers: { waitForReady },
    workspaces: {
      ref: () => ({
        agents: {
          create: async (options: { prompt: string; config: { provider: string } }) => {
            calls.prompts.push(options.prompt);
            calls.providers.push(options.config.provider);
            const lastMessage = typeof answer === "string" ? answer : answer(options.config.provider);
            return {
              id: "agent-1",
              waitForFinish: async () =>
                lastMessage === HANGS
                  ? new Promise(() => undefined)
                  : { status: "idle", lastMessage, error: null, final: null },
              timeline: { subscribe: () => Object.assign(() => undefined, { ready: Promise.resolve() }) },
              archive,
            };
          },
        },
      }),
    },
    agents: { ref: () => ({ archive }) },
  };
  return { paseo: paseo as unknown as PluginHandlerContext["paseo"], calls };
}

async function settled(store: GuideStore, directory: string): ReturnType<GuideStore["read"]> {
  for (let i = 0; i < 500; i++) {
    const state = await store.read(target(directory));
    if (state.job?.status !== "running") return state;
    await new Promise((done) => setTimeout(done, 20));
  }
  throw new Error("generation never settled");
}

const ANSWER = JSON.stringify({
  sections: [
    { title: "Rename", description: "Shouts two.", regions: [{ hunk: "h0", from: 0, to: 3 }], files: [] },
    { title: "Notes", description: "Adds notes.", regions: [{ hunk: "h1", from: 0, to: 0 }], files: [] },
  ],
});

test("a generation runs one agent, stores a private guide and archives the agent", async () => {
  const repo = repoWithChanges();
  const cache = scratchDirectory();
  const { paseo, calls } = fakePaseo(ANSWER);
  const store = new GuideStore(cache, async () => ({ model: "", backupModel: "" }));

  const job = store.generate({ ...target(repo), workspaceId: "w" }, paseo);
  assert.equal(store.generate({ ...target(repo), workspaceId: "w" }, paseo), job);
  const { job: finished, guide } = await settled(store, repo);

  assert.equal(finished, null);
  assert.deepEqual(
    guide?.sections.map((section) => section.title),
    ["Rename", "Notes"],
  );
  assert.equal(guide?.model, "fake/model");
  assert.deepEqual(calls.providers, ["fake/model"]);
  assert.equal(calls.prompts.length, 1);
  assert.equal(calls.archived, 1);
  const files = readdirSync(cache);
  assert.equal(files.length, 1);
  assert.equal(statSync(join(cache, files[0])).mode & 0o777, 0o600);
});

test("canceling a generation drops its job at once, archives its agent and keeps no guide", async () => {
  const repo = repoWithChanges();
  const { paseo, calls } = fakePaseo(HANGS);
  const store = new GuideStore(scratchDirectory(), async () => ({ model: "", backupModel: "" }));

  store.generate({ ...target(repo), workspaceId: "w" }, paseo);
  await until(() => calls.prompts.length > 0);
  store.cancel(target(repo));

  assert.equal(store.job(target(repo)), null);
  await until(() => calls.archived > 0);
  assert.deepEqual(await store.read(target(repo)), { job: null, guide: null });
});

test("a generation started right after a cancel runs to its guide, untouched by the canceled one", async () => {
  const repo = repoWithChanges();
  const { paseo, calls } = fakePaseo(() => (calls.prompts.length === 1 ? HANGS : ANSWER));
  const store = new GuideStore(scratchDirectory(), async () => ({ model: "", backupModel: "" }));

  store.generate({ ...target(repo), workspaceId: "w" }, paseo);
  await until(() => calls.prompts.length > 0);
  store.cancel(target(repo));
  const job = store.generate({ ...target(repo), workspaceId: "w" }, paseo);

  assert.equal(store.job(target(repo)), job);
  const { job: finished, guide } = await settled(store, repo);
  assert.equal(finished, null);
  assert.deepEqual(
    guide?.sections.map((section) => section.title),
    ["Rename", "Notes"],
  );
});

async function until(done: () => boolean): Promise<void> {
  for (let i = 0; i < 500 && !done(); i++) await new Promise((tick) => setTimeout(tick, 10));
  assert.ok(done(), "condition never held");
}

async function promptWith(settings: Partial<ReviewSettings>): Promise<string> {
  const repo = freshRepo();
  const body = ["a", "b", "c", "d", "e", "f", "g"].map((name, index) => `    const ${name} = ${index + 1};`);
  const source = (lines: string[]) => ["export class Store {", "  load(): void {", ...lines, "  }", "}", ""].join("\n");
  writeIn(repo, "store.ts", source(body));
  gitIn(repo, "add", "-A");
  gitIn(repo, "commit", "-q", "-m", "base");
  writeIn(repo, "store.ts", source(body.map((line) => line.replace("e = 5", "e = 50"))));
  const { paseo, calls } = fakePaseo(ANSWER);
  const store = new GuideStore(scratchDirectory(), async () => settings);

  store.generate({ ...target(repo), workspaceId: "w" }, paseo);
  await settled(store, repo);
  return calls.prompts[0];
}

test("the prompt carries the configured surrounding lines and enclosing declarations from the repository", async () => {
  const prompt = await promptWith({ promptContextLines: 1, promptScope: true });

  assert.match(prompt, /\nscope\t export class Store \{\nscope\t {3}load\(\): void \{\nnear\t {5}const a = 1;\n0\t {5}const b = 2;\n/);
  assert.match(prompt, /\n7\t {3}\}\nnear\t \}\n<\/diff>/);
});

test("defaults give context and a 500-line section guide, and both context settings off give none", async () => {
  const contextLines = (prompt: string) => prompt.split("\n").filter((line) => /^(?:scope|near)\t/.test(line)).length;
  const defaults = await promptWith({});

  assert.equal(contextLines(defaults), 4);
  assert.match(defaults, /Aim for roughly 500 changed lines .* These changes total about 2, so one section/);
  assert.equal(contextLines(await promptWith({ promptContextLines: 0, promptScope: false })), 0);
});

test("viewed marks and comments persist through concurrent writes and a new guide", async () => {
  const repo = repoWithChanges();
  const cache = scratchDirectory();
  const states = new ReviewStates(cache);
  const slot = target(repo);
  const mark = (path: string, fingerprint: string, viewed = true) =>
    states.apply(slot, { kind: "viewed", marks: [{ path, fingerprint }], viewed });
  const save = (comment: DraftComment) => states.apply(slot, { kind: "comments", remove: [], save: [comment] });
  await Promise.all([mark("app.ts", "1"), mark("app.ts", "2"), mark("notes.md", "1")]);
  await mark("app.ts", "1", false);

  const comment: DraftComment = {
    id: "c1",
    filePath: "app.ts",
    side: "new",
    startLine: 2,
    lineNumber: 2,
    body: "Why shout?",
    context: {
      hunkHeader: "@@ -1,3 +1,3 @@",
      targetLine: { oldLineNumber: null, newLineNumber: 2, type: "add", content: "TWO" },
      lines: [],
    },
    suggestion: null,
    excerpt: null,
    createdAt: "2026-10-21T00:00:00.000Z",
  };
  await Promise.all([save(comment), save({ ...comment, id: "c2" })]);
  await save({ ...comment, body: "Why shout two?" });
  await states.apply(slot, { kind: "comments", remove: ["c2"], save: [] });

  const store = new GuideStore(cache, async () => ({ model: "fake/model", backupModel: "" }));
  store.generate({ ...slot, workspaceId: "w" }, fakePaseo(ANSWER).paseo);
  await settled(store, repo);

  assert.deepEqual(await new ReviewStates(cache).read(slot), {
    viewed: [
      { path: "app.ts", fingerprint: "2" },
      { path: "notes.md", fingerprint: "1" },
    ],
    comments: [{ ...comment, body: "Why shout two?" }],
  });
  const slotName = createHash("sha256").update(`${repo}\0uncommitted`).digest("hex").slice(0, 32);
  assert.deepEqual(readdirSync(cache).sort(), [`${slotName}.json`, `${slotName}.state.json`]);
});

test("a review state that no longer reads is set aside rather than overwritten by the next change", async () => {
  const cache = scratchDirectory();
  const slot = target("/repo");
  const slotName = createHash("sha256").update(`${slot.directory}\0uncommitted`).digest("hex").slice(0, 32);
  const unreadable = JSON.stringify({ viewed: [], comments: [{ id: "c1", from: "a newer version" }] });
  writeFileSync(join(cache, `${slotName}.state.json`), unreadable);

  assert.deepEqual(await new ReviewStates(cache).read(slot), { viewed: [], comments: [] });
  await new ReviewStates(cache).apply(slot, { kind: "viewed", marks: [{ path: "a.ts", fingerprint: "1" }], viewed: true });

  const kept = readdirSync(cache).filter((name) => name.startsWith(`${slotName}.state.json.unreadable-`));
  assert.equal(kept.length, 1);
  assert.equal(readFileSync(join(cache, kept[0]), "utf8"), unreadable);
});

test("an unusable answer fails the job and keeps the agent for inspection", async () => {
  const repo = repoWithChanges();
  const { paseo, calls } = fakePaseo("I could not do it.");
  const store = new GuideStore(scratchDirectory(), async () => ({ model: "", backupModel: "" }));
  store.generate({ ...target(repo), workspaceId: "w" }, paseo);
  const { job, guide } = await settled(store, repo);

  assert.equal(job?.status, "failed");
  assert.match(job?.status === "failed" ? job.error : "", /answer was unusable: no JSON object/);
  assert.equal(job?.agentId, "agent-1");
  assert.equal(guide, null);
  assert.equal(calls.archived, 0);
});

const OTHER_READY = [
  { provider: "fake", status: "ready", models: [{ id: "model", label: "Model", isDefault: true }] },
  { provider: "other", status: "ready", models: [{ id: "backup", label: "Backup", isDefault: true }] },
];

test("a guide records the backup when the first model's run failed", async () => {
  const repo = repoWithChanges();
  const { paseo, calls } = fakePaseo(
    (model) => (model === "fake/model" ? "You've hit your limit" : ANSWER),
    async () => ({ entries: OTHER_READY }),
  );
  const store = new GuideStore(scratchDirectory(), async () => ({ model: "fake/model", backupModel: "other/backup" }));
  store.generate({ ...target(repo), workspaceId: "w" }, paseo);
  const { job, guide } = await settled(store, repo);

  assert.equal(job, null);
  assert.equal(guide?.model, "other/backup");
  assert.deepEqual(calls.providers, ["fake/model", "other/backup"]);
  assert.equal(calls.archived, 2);
});

test("a configured model whose provider isn't ready goes straight to the backup", async () => {
  const repo = repoWithChanges();
  const { paseo, calls } = fakePaseo(ANSWER, async () => ({
    entries: [{ ...OTHER_READY[0], status: "error" }, OTHER_READY[1]],
  }));
  const store = new GuideStore(scratchDirectory(), async () => ({ model: "fake/model", backupModel: "other/backup" }));
  store.generate({ ...target(repo), workspaceId: "w" }, paseo);
  const { guide } = await settled(store, repo);

  assert.equal(guide?.model, "other/backup");
  assert.deepEqual(calls.providers, ["other/backup"]);
});

test("providers that never report ready still leave the configured model to run", async () => {
  const repo = repoWithChanges();
  const { paseo, calls } = fakePaseo(ANSWER, async () => {
    throw new Error("timed out");
  });
  const store = new GuideStore(scratchDirectory(), async () => ({ model: "fake/model", backupModel: "" }));
  store.generate({ ...target(repo), workspaceId: "w" }, paseo);
  const { guide } = await settled(store, repo);

  assert.equal(guide?.model, "fake/model");
  assert.deepEqual(calls.providers, ["fake/model"]);
});

test("no ready provider and nothing configured fails with where to pick a model", async () => {
  const repo = repoWithChanges();
  const { paseo, calls } = fakePaseo(ANSWER, async () => ({ entries: [] }));
  const store = new GuideStore(scratchDirectory(), async () => ({ model: "", backupModel: "" }));
  store.generate({ ...target(repo), workspaceId: "w" }, paseo);
  const { job } = await settled(store, repo);

  assert.equal(job?.status === "failed" ? job.error : "", "No agent provider is ready. Pick a model under Settings → Plugins → Review assist.");
  assert.deepEqual(calls.providers, []);
});
