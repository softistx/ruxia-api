import { describe, expect, test } from "bun:test";
import { PersonaAvatarsPurge } from "./personas.purge";

function purge(sweep: (before: Date) => Promise<number>) {
  const log: string[] = [];
  const stops: string[] = [];
  let ticks = 0;
  const now = new Date("2026-12-02T12:00:00Z");
  const purger = new PersonaAvatarsPurge({
    avatars: { sweepUnlinked: sweep },
    ticker: () => {
      ticks += 1;
      return () => void stops.push("stopped");
    },
    now: () => now,
    intervalMs: 1000,
    ttlMs: 60_000,
    log: (message) => log.push(message),
  });
  return { purger, log, stops, ticks: () => ticks };
}

describe("PersonaAvatarsPurge", () => {
  test("sweeps what is older than the grace and counts it", async () => {
    let seen: Date | undefined;
    const { purger } = purge(async (before) => {
      seen = before;
      return 3;
    });
    expect(await purger.tick()).toBe(3);
    expect(seen?.toISOString()).toBe("2026-12-02T11:59:00.000Z");
  });

  test("a failure is logged, never thrown", async () => {
    const { purger, log } = purge(async () => {
      throw new Error("db down");
    });
    expect(await purger.tick()).toBe(0);
    expect(log).toEqual(["avatars purge failed: Error"]);
  });

  test("a tick is skipped while the previous one runs", async () => {
    let release: () => void = () => {};
    const { purger } = purge(
      () => new Promise<number>((resolve) => (release = () => resolve(1))),
    );
    const first = purger.tick();
    expect(await purger.tick()).toBe(0);
    release();
    expect(await first).toBe(1);
  });

  test("starts once and stops", () => {
    const { purger, stops, ticks } = purge(async () => 0);
    purger.start();
    purger.start();
    expect(ticks()).toBe(1);
    purger.stop();
    expect(stops).toEqual(["stopped"]);
  });
});
