import { describe, expect, test } from "bun:test";
import { VoiceClipsPurge } from "./voice.purge";

function purge(batches: number[], batch = 2) {
  const taken = [...batches];
  const log: string[] = [];
  let ticks = 0;
  const stops: string[] = [];
  const purger = new VoiceClipsPurge({
    clips: {
      sweepAll: async () => {
        const next = taken.shift();
        if (next === undefined) throw new Error("db down");
        return next;
      },
    },
    ticker: (_ms, run) => {
      ticks += 1;
      void run;
      return () => void stops.push("stopped");
    },
    intervalMs: 1000,
    batch,
    log: (message) => log.push(message),
  });
  return { purger, log, stops, ticks: () => ticks };
}

describe("VoiceClipsPurge", () => {
  test("takes batches until a short one and counts what it removed", async () => {
    const { purger } = purge([2, 2, 1]);
    expect(await purger.tick()).toBe(5);
  });

  test("a failing database is logged, never thrown", async () => {
    const { purger, log } = purge([]);
    expect(await purger.tick()).toBe(0);
    expect(log).toEqual(["voice clips purge failed: Error"]);
  });

  test("starts once and stops", async () => {
    const { purger, stops, ticks } = purge([0, 0]);
    purger.start();
    purger.start();
    expect(ticks()).toBe(1);
    purger.stop();
    expect(stops).toEqual(["stopped"]);
  });
});
