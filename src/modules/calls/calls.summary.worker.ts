import type { Handler, Worker, WorkOptions } from "@softistx/redis";
import type { callSummaries } from "../../config/queues";
import type { CallSummaries, CallSummaryJob } from "./calls.summary.service";

// The queue the worker takes jobs from: the `callSummaries` queue's `work`,
// bound by @softistx/redis over Redis or in this process.
export interface CallSummaryJobs {
  work(
    handler: Handler<(typeof callSummaries)["schema"]>,
    options?: WorkOptions,
  ): Worker;
}

// Where the end of a transcribed call is told. It never throws: the call has
// ended whether or not its summary is queued.
export interface CallSummaryQueue {
  enqueue(job: CallSummaryJob): Promise<void>;
}

// The background worker of the call summaries. Started from src/server.ts
// only, never by a request or a spec (specs call `write`).
export class CallSummaryWorker {
  private worker: Worker | undefined;

  constructor(
    private readonly jobs: CallSummaryJobs,
    private readonly summaries: Pick<CallSummaries, "write">,
  ) {}

  start() {
    if (this.worker) return;
    this.worker = this.jobs.work((job) => this.summaries.write(job.data), {
      concurrency: 2,
    });
  }

  // Stops taking jobs and waits for the ones running.
  async stop() {
    const worker = this.worker;
    this.worker = undefined;
    await worker?.close({ grace: "10s" });
  }
}

// The queue as the calls enqueue on it: one job per ended call.
export const callSummaryQueue = (
  jobs: { add(data: CallSummaryJob): Promise<unknown> },
  warn: (message: string) => void,
): CallSummaryQueue => ({
  enqueue: async (job) => {
    try {
      await jobs.add(job);
    } catch (error) {
      warn(`call summary not queued: ${(error as Error).name}`);
    }
  },
});
