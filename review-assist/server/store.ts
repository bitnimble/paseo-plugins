import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import { JsonSlots, type Target, targetKey, targetSlot } from "../kit/server/slots";
import { parseDiff } from "../kit/shared/diff";
import { messageOf } from "../kit/shared/errors";
import { buildGuide } from "../shared/guide";
import { type GuideJob, type GuideRecord, guideRecordSchema } from "../shared/protocol";
import { type ReviewSettings, reviewSettings } from "../shared/settings";
import { readBlob, readDiff } from "./git";
import { readPromptContext } from "./prompt-context";
import { GenerationCanceled, SegmentError, proposeSections, resolveModels } from "./segment";

export class GuideStore {
  private readonly jobs = new Map<string, GuideJob>();
  private readonly running = new Map<string, AbortController>();
  private readonly records: JsonSlots<GuideRecord>;

  constructor(
    directory: string,
    private readonly settings: () => Promise<Partial<ReviewSettings>>,
  ) {
    this.records = new JsonSlots(directory, guideRecordSchema);
  }

  async read(target: Target): Promise<{ job: GuideJob | null; guide: GuideRecord | null }> {
    return { job: this.job(target), guide: await this.records.read(targetSlot(target)) };
  }

  job(target: Target): GuideJob | null {
    return this.jobs.get(targetKey(target)) ?? null;
  }

  generate(target: Target & { workspaceId: string }, paseo: PluginHandlerContext["paseo"]): GuideJob {
    const key = targetKey(target);
    const current = this.jobs.get(key);
    if (current?.status === "running") {
      return current;
    }
    const job: GuideJob = { status: "running", agentId: null, startedAt: new Date().toISOString() };
    const cancel = new AbortController();
    this.jobs.set(key, job);
    this.running.set(key, cancel);
    const settle = (next: GuideJob | null): void => {
      // A canceled run settles after the job it ran for is gone, maybe replaced by a new one.
      if (this.running.get(key) !== cancel) return;
      this.running.delete(key);
      if (next == null) this.jobs.delete(key);
      else this.jobs.set(key, next);
    };
    void this.run(key, cancel, target, paseo).then(
      () => settle(null),
      (error: unknown) =>
        settle(
          error instanceof GenerationCanceled
            ? null
            : {
                status: "failed",
                agentId: error instanceof SegmentError ? error.agentId : (this.jobs.get(key)?.agentId ?? null),
                error: messageOf(error),
              },
        ),
    );
    return job;
  }

  cancel(target: Target): void {
    const key = targetKey(target);
    this.running.get(key)?.abort();
    this.running.delete(key);
    if (this.jobs.get(key)?.status === "running") this.jobs.delete(key);
  }

  dispose(): void {
    for (const cancel of this.running.values()) cancel.abort();
  }

  private async run(
    key: string,
    cancel: AbortController,
    target: Target & { workspaceId: string },
    paseo: PluginHandlerContext["paseo"],
  ): Promise<void> {
    const snapshot = await readDiff(target.directory, target.mode);
    if (snapshot.raw === "") {
      throw new Error("There are no changes to review.");
    }
    const diff = parseDiff(snapshot.raw, snapshot.facts);
    const settings = reviewSettings.schema.parse(await this.settings());
    const models = await resolveModels(paseo, target.directory, settings.model, settings.backupModel);
    const context = await readPromptContext(
      diff,
      (side, path) => readBlob(snapshot.root, side === "new" ? snapshot.tree : snapshot.base.sha, path),
      { lines: settings.promptContextLines, scope: settings.promptScope },
    );
    const proposal = await proposeSections(paseo, {
      workspaceId: target.workspaceId,
      models,
      diff,
      sectionLines: settings.sectionLines,
      sectionOrder: settings.sectionOrder,
      context,
      cancel,
      onAgent: (agentId) => {
        const job = this.jobs.get(key);
        if (job?.status === "running" && this.running.get(key) === cancel) this.jobs.set(key, { ...job, agentId });
      },
    });
    const record: GuideRecord = {
      diffHash: snapshot.hash,
      raw: snapshot.raw,
      base: snapshot.base,
      root: snapshot.root,
      tree: snapshot.tree,
      facts: snapshot.facts,
      sections: buildGuide(diff, proposal),
      model: models.current,
      createdAt: new Date().toISOString(),
    };
    await this.records.update(targetSlot(target), () => {
      if (cancel.signal.aborted) throw new GenerationCanceled();
      return record;
    });
  }
}
