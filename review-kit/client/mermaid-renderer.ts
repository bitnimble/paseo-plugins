import type { MermaidFormat, MermaidJob, MermaidOutcome, MermaidPageMessage, MermaidRequest } from "../mermaid/messages";

const DRAW_TIMEOUT_MS = 30_000;
const LOAD_TIMEOUT_MS = 120_000;
const MAX_MERMAID_CHARS = 200_000;
// Paseo drops a post over its queue of 50 when the page isn't taking messages yet.
const MAX_IN_FLIGHT = 4;

/**
 * Draws diagrams in a page a frame loads only once one is asked for; the frame posts each request to
 * its page and hands back what the page answers.
 */
export class MermaidRenderer {
  private send: ((request: MermaidRequest) => void) | null = null;
  private readonly waiting: MermaidRequest[] = [];
  private readonly inFlight = new Set<number>();
  private readonly pending = new Map<number, { resolve(outcome: MermaidOutcome): void; reject(error: Error): void }>();
  private nextId = 0;
  private watchdog: ReturnType<typeof setTimeout> | undefined;
  private state = { wanted: false, attempt: 0 };
  private readonly listeners = new Set<() => void>();

  constructor(private readonly timeouts = { draw: DRAW_TIMEOUT_MS, load: LOAD_TIMEOUT_MS }) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  /** Whether a frame should be up, and which page load it is on: a new attempt replaces a stuck page. */
  readonly snapshot = (): { readonly wanted: boolean; readonly attempt: number } => this.state;

  draw(job: MermaidJob, format: MermaidFormat): Promise<MermaidOutcome> {
    const chars = job.kind === "diff" ? job.before.length + job.after.length : job.source.length;
    if (chars > MAX_MERMAID_CHARS) return Promise.resolve({ status: "unavailable", reason: "The diagram is too large to draw." });
    const request: MermaidRequest = { ...job, id: this.nextId++, format };
    return new Promise((resolve, reject) => {
      this.pending.set(request.id, { resolve, reject });
      this.waiting.push(request);
      if (this.pending.size === 1) this.watch();
      this.pump();
      if (!this.state.wanted) this.update({ wanted: true });
    });
  }

  /** A message from the page; `send` posts a request to it. */
  receive(message: unknown, send: (request: MermaidRequest) => void): void {
    if (!isPageMessage(message)) return;
    if (message.type === "ready") {
      this.send = send;
      this.watch();
      this.pump();
      return;
    }
    const waiter = this.pending.get(message.id);
    if (waiter == null) return;
    this.pending.delete(message.id);
    this.inFlight.delete(message.id);
    if (message.type === "outcome") waiter.resolve(message.outcome);
    else waiter.reject(new Error(message.reason));
    this.watch();
    this.pump();
  }

  /**
   * Rejects every diagram waiting, as when the page couldn't load, rather than answering for them, so
   * the failure is retried rather than kept; the next diagram asked for loads the page afresh.
   */
  fail(reason: string): void {
    clearTimeout(this.watchdog);
    this.send = null;
    this.waiting.length = 0;
    this.inFlight.clear();
    const waiting = [...this.pending.values()];
    this.pending.clear();
    for (const { reject } of waiting) reject(new Error(reason));
    this.update({ wanted: false, attempt: this.state.attempt + 1 });
  }

  private pump(): void {
    const { send } = this;
    if (send == null) return;
    while (this.inFlight.size < MAX_IN_FLIGHT) {
      const request = this.waiting.shift();
      if (request == null) return;
      this.inFlight.add(request.id);
      send(request);
    }
  }

  /** The page draws one at a time, so only a wait with no drawing finished counts as stuck. */
  private watch(): void {
    clearTimeout(this.watchdog);
    if (this.pending.size === 0) return;
    const loaded = this.send != null;
    this.watchdog = setTimeout(
      () => this.fail(loaded ? "The diagram took too long to draw." : "The diagram renderer didn't load in time."),
      loaded ? this.timeouts.draw : this.timeouts.load,
    );
  }

  private update(change: Partial<{ wanted: boolean; attempt: number }>): void {
    this.state = { ...this.state, ...change };
    for (const listener of this.listeners) listener();
  }
}

function isPageMessage(message: unknown): message is MermaidPageMessage {
  return (
    typeof message === "object" &&
    message != null &&
    "type" in message &&
    (message.type === "ready" || message.type === "outcome" || message.type === "failed")
  );
}
