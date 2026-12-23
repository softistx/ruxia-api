import { describe, expect, test } from "bun:test";
import type { CallSummaryJob } from "./calls.summary.service";
import {
  type CallSummaryJobs,
  CallSummaryWorker,
  callSummaryQueue,
} from "./calls.summary.worker";

const job: CallSummaryJob = { callId: "c1", callType: "CALL" };

describe("CallSummaryWorker", () => {
  test("writes the summary of each job, and closes its worker", async () => {
    const written: CallSummaryJob[] = [];
    let closed = 0;
    let handle: ((taken: { data: CallSummaryJob }) => unknown) | undefined;
    const jobs = {
      work: (handler: typeof handle) => {
        handle = handler;
        return {
          close: async () => {
            closed += 1;
          },
        };
      },
    } as unknown as CallSummaryJobs;
    const worker = new CallSummaryWorker(jobs, {
      write: async (taken) => {
        written.push(taken);
      },
    });
    worker.start();
    await handle?.({ data: job });
    expect(written).toEqual([job]);
    await worker.stop();
    await worker.stop();
    expect(closed).toBe(1);
  });
});

describe("callSummaryQueue", () => {
  test("a queue that refuses is warned about, never thrown", async () => {
    const warned: string[] = [];
    const added: CallSummaryJob[] = [];
    await callSummaryQueue({ add: async (data) => added.push(data) }, (m) =>
      warned.push(m),
    ).enqueue(job);
    await callSummaryQueue(
      {
        add: async () => {
          throw new Error("down");
        },
      },
      (m) => warned.push(m),
    ).enqueue(job);
    expect(added).toEqual([job]);
    expect(warned).toEqual(["call summary not queued: Error"]);
  });
});
