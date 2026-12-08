import { beforeEach, describe, expect, test } from "bun:test";
import { migrate, rollback } from "@softistx/mongo/migrations";
import type { Db } from "mongodb";
import { appMongo } from "../config/db";
import { voiceSessionsErrors } from "./2026-12-06-voice-sessions-errors.migration";
import en from "./2026-12-07-split-personas/translations.en.json";
import fr from "./2026-12-07-split-personas/translations.fr.json";
import { id, splitPersonas } from "./2026-12-07-split-personas.migration";
import { migrations } from "./index";

let db: Db;
beforeEach(async () => {
  db = appMongo.db.client.db("ruxia-migrations-test");
  await db.dropDatabase();
  await db.createCollection("translations");
});

const rows = () => db.collection<{ _id: string }>("translations");
const typeOf = async (key: string) =>
  (await db.collection("personas").findOne({ _id: key as never }))?.["type"];

describe(id, () => {
  test("French and English name the same keys", () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(fr).sort());
  });

  test("up moves the misplaced assistants to companions and keeps the others", async () => {
    await db.collection("personas").insertMany([
      { _id: "adult" as never, type: "assistant", mature: true, name: "a" },
      { _id: "aged" as never, type: "assistant", age: 30, name: "b" },
      {
        _id: "evolves" as never,
        type: "assistant",
        relationshipEvolves: true,
        name: "c",
      },
      { _id: "plain" as never, type: "assistant", age: null, name: "d" },
      { _id: "bare" as never, type: "assistant", name: "e" },
      { _id: "comp" as never, type: "companion", age: 25, name: "f" },
    ]);
    await migrate(db, [splitPersonas]);
    expect(await typeOf("adult")).toBe("companion");
    expect(await typeOf("aged")).toBe("companion");
    expect(await typeOf("evolves")).toBe("companion");
    expect(await typeOf("plain")).toBe("assistant");
    expect(await typeOf("bare")).toBe("assistant");
    expect(await typeOf("comp")).toBe("companion");
    expect(await db.collection("personas").countDocuments()).toBe(6);
  });

  test("up adds the texts in both languages", async () => {
    await migrate(db, migrations);
    for (const key of Object.keys(fr) as (keyof typeof fr)[]) {
      expect(await rows().findOne({ _id: key })).toMatchObject({
        texts: { fr: fr[key], en: en[key] },
      });
    }
  });

  test("down removes only its own text", async () => {
    await migrate(db, migrations);
    await rollback(db, migrations, { to: id });
    const total = await rows().countDocuments();
    await rollback(db, migrations, { to: voiceSessionsErrors.id });
    expect(await rows().countDocuments()).toBe(total - Object.keys(fr).length);
  });
});
