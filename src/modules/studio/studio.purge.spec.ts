import { describe, expect, test } from "bun:test";
import { appMongo } from "../../config/db";
import { StudioDraftsPurge } from "./studio.purge";

const now = new Date("2027-02-01T12:00:00Z");
const day = 24 * 60 * 60 * 1000;

function purge(log: string[] = []) {
  const stops: string[] = [];
  const purger = new StudioDraftsPurge({
    mongo: appMongo,
    ticker: () => () => void stops.push("stopped"),
    now: () => now,
    intervalMs: 1000,
    log: (message) => log.push(message),
  });
  return { purger, stops };
}

const owner = crypto.randomUUID();
const draft = (ageDays: number) => ({
  ownerId: owner,
  kind: "template" as const,
  brief: "b",
  fields: {},
  version: 1,
  createdAt: new Date(now.getTime() - ageDays * day),
  updatedAt: new Date(now.getTime() - ageDays * day),
});

describe("StudioDraftsPurge", () => {
  test("removes the drafts unchanged for more than 30 days, across members", async () => {
    await appMongo.db.studioDrafts.raw.insertMany([
      draft(31),
      draft(45),
      draft(29),
      draft(1),
    ] as never[]);
    const { purger } = purge();
    expect(await purger.tick()).toBeGreaterThanOrEqual(2);
    const left = await appMongo.db.studioDrafts.raw
      .find({ ownerId: owner })
      .toArray();
    expect(left.map((d) => d.updatedAt.getTime()).sort()).toEqual([
      now.getTime() - 29 * day,
      now.getTime() - day,
    ]);
  });

  test("a failure is logged, never thrown", async () => {
    const log: string[] = [];
    const purger = new StudioDraftsPurge({
      mongo: {
        db: {
          studioDrafts: {
            raw: {
              deleteMany: async () => {
                throw new Error("db down");
              },
            },
          },
        },
      } as never,
      ticker: () => () => {},
      now: () => now,
      intervalMs: 1000,
      log: (message) => log.push(message),
    });
    expect(await purger.tick()).toBe(0);
    expect(log).toEqual(["studio purge failed: Error"]);
  });

  test("start ticks on the interval and stop clears it", () => {
    const { purger, stops } = purge();
    purger.start();
    purger.start();
    purger.stop();
    expect(stops).toEqual(["stopped"]);
  });
});
