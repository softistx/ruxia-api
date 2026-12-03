import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineMigration, migrate, rollback } from "@softistx/mongo/migrations";
import type { Db } from "mongodb";
import { insertLegacy } from "../../test/migrations";
import { appMongo } from "../config/db";
import {
  clavixSubs,
  id,
  pairsOf,
  rekeyUsers,
} from "./2026-12-20-clavix-subs.migration";

const OLD = "01990000-0000-7000-8000-00000000000a";
const NEW = "01990000-0000-7000-8000-00000000000b";
const SAME = "01990000-0000-7000-8000-00000000000c";

let db: Db;
let dir: string;
beforeEach(async () => {
  db = appMongo.db.client.db("ruxia-clavix-subs-test");
  await db.dropDatabase();
  dir = mkdtempSync(join(tmpdir(), "clavix-subs-"));
});
afterEach(() => {
  delete Bun.env["CLAVIX_USER_MAPPING_FILE"];
  rmSync(dir, { recursive: true, force: true });
});

const mapping = (...lines: object[]) => {
  const file = join(dir, "mapping.jsonl");
  writeFileSync(file, lines.map((l) => JSON.stringify(l)).join("\n"));
  Bun.env["CLAVIX_USER_MAPPING_FILE"] = file;
};

describe("pairsOf", () => {
  test("drops identity rows and blank lines", () => {
    const text = [
      JSON.stringify({ externalId: OLD, sub: NEW }),
      "",
      JSON.stringify({ externalId: SAME, sub: SAME }),
    ].join("\n");
    expect(pairsOf(text)).toEqual([{ from: OLD, to: NEW }]);
  });

  test("refuses a sub that is another user's old id", () => {
    const text = [
      JSON.stringify({ externalId: OLD, sub: NEW }),
      JSON.stringify({ externalId: NEW, sub: SAME }),
    ].join("\n");
    expect(() => pairsOf(text)).toThrow();
  });

  test("refuses a sub that is no UUID, at the first bad line", () => {
    const text = [
      JSON.stringify({ externalId: OLD, sub: "not-a-uuid" }),
      "{not json",
    ].join("\n");
    expect(() => pairsOf(text)).toThrow("no UUID");
  });

  test("refuses a line without externalId and sub", () => {
    expect(() => pairsOf(JSON.stringify({ sub: NEW }))).toThrow();
  });
});

describe(id, () => {
  test("rekeyUsers moves owners, actor stamps and the member _id", async () => {
    await insertLegacy(
      db.collection("members"),
      { _id: OLD as never, name: "a", email: "a@x.test", createdBy: OLD },
      { _id: SAME as never, name: "b", email: "b@x.test" },
    );
    await insertLegacy(db.collection("personas"), {
      _id: "p1" as never,
      ownerId: OLD,
      updatedBy: OLD,
    });
    await insertLegacy(db.collection("personas"), {
      _id: "p2" as never,
      ownerId: SAME,
    });
    const moved = await rekeyUsers(db, [{ from: OLD, to: NEW }]);
    expect(moved).toBeGreaterThan(0);
    const member = await db
      .collection("members")
      .findOne({ _id: NEW as never });
    expect(member?.["janusId"]).toBe(OLD);
    expect(member?.["createdBy"]).toBe(NEW);
    // The old document stays, marked and with no address, for the rollback.
    expect(
      await db.collection("members").findOne({ _id: OLD as never }),
    ).toMatchObject({ movedTo: NEW, email: `moved:${OLD}` });
    expect(
      await db.collection("members").findOne({ _id: SAME as never }),
    ).not.toBeNull();
    const p1 = await db.collection("personas").findOne({ _id: "p1" as never });
    expect(p1?.["ownerId"]).toBe(NEW);
    expect(p1?.["updatedBy"]).toBe(NEW);
    const p2 = await db.collection("personas").findOne({ _id: "p2" as never });
    expect(p2?.["ownerId"]).toBe(SAME);
  });

  test("a live document already under the new id stops the run", async () => {
    await insertLegacy(
      db.collection("members"),
      { _id: OLD as never, name: "a", email: "a@x.test" },
      { _id: NEW as never, name: "b", email: "b@x.test" },
    );
    await expect(rekeyUsers(db, [{ from: OLD, to: NEW }])).rejects.toThrow(
      /duplicate key|E11000/,
    );
  });

  test("a second run changes nothing", async () => {
    await insertLegacy(db.collection("personas"), {
      _id: "p1" as never,
      ownerId: OLD,
    });
    await rekeyUsers(db, [{ from: OLD, to: NEW }]);
    expect(await rekeyUsers(db, [{ from: OLD, to: NEW }])).toBe(0);
  });

  test("up without a mapping file is a no-op", async () => {
    await insertLegacy(db.collection("personas"), {
      _id: "p1" as never,
      ownerId: OLD,
    });
    await migrate(db, [clavixSubs]);
    const p1 = await db.collection("personas").findOne({ _id: "p1" as never });
    expect(p1?.["ownerId"]).toBe(OLD);
  });

  test("up with a file re-keys, keeping the old id", async () => {
    mapping({ externalId: OLD, sub: NEW });
    await insertLegacy(db.collection("members"), {
      _id: OLD as never,
      name: "a",
    });
    await insertLegacy(db.collection("personas"), {
      _id: "p1" as never,
      ownerId: OLD,
    });
    await migrate(db, [clavixSubs]);
    expect(
      (await db.collection("personas").findOne({ _id: "p1" as never }))?.[
        "ownerId"
      ],
    ).toBe(NEW);
    expect(
      (await db.collection("members").findOne({ _id: NEW as never }))?.[
        "janusId"
      ],
    ).toBe(OLD);
  });

  test("down then up: nothing is deleted, the rollback puts the old id back, janusId only on the forward pass", async () => {
    mapping({ externalId: OLD, sub: NEW });
    await insertLegacy(db.collection("members"), {
      _id: OLD as never,
      name: "a",
      email: "a@x.test",
    });
    await insertLegacy(db.collection("memberBudgets"), {
      _id: OLD as never,
      monthlyUsd: 5,
    });
    const members = db.collection("members");
    const budgets = db.collection("memberBudgets");
    const before = defineMigration({
      id: "2026-12-19-before",
      async up() {},
      async down() {},
    });
    const list = [before, clavixSubs];

    await migrate(db, list);
    expect(await members.findOne({ _id: NEW as never })).toMatchObject({
      email: "a@x.test",
      janusId: OLD,
    });
    expect(await budgets.findOne({ _id: OLD as never })).toMatchObject({
      movedTo: NEW,
    });
    expect(await members.countDocuments()).toBe(2);

    await rollback(db, list, { to: before.id });
    const back = await members.findOne({ _id: OLD as never });
    expect(back).toMatchObject({ email: "a@x.test", janusId: null });
    expect(back?.["movedTo"]).toBeUndefined();
    expect(await members.findOne({ _id: NEW as never })).toMatchObject({
      movedTo: OLD,
      email: `moved:${NEW}`,
    });
    expect(await members.countDocuments()).toBe(2);
    expect(
      (await budgets.findOne({ _id: OLD as never }))?.["movedTo"],
    ).toBeUndefined();

    await migrate(db, list);
    expect(await members.findOne({ _id: NEW as never })).toMatchObject({
      email: "a@x.test",
      janusId: OLD,
    });
    expect(
      (await members.findOne({ _id: NEW as never }))?.["movedTo"],
    ).toBeUndefined();
    expect(await members.findOne({ _id: OLD as never })).toMatchObject({
      movedTo: NEW,
    });
    expect(await members.countDocuments()).toBe(2);
  });
});
