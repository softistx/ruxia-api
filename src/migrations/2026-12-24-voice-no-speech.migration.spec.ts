import { beforeEach, describe, expect, test } from "bun:test";
import { migrate, rollback } from "@softistx/mongo/migrations";
import type { Db } from "mongodb";
import { appMongo } from "../config/db";
import { conversationsDeletedPersonas } from "./2026-12-23-conversations-deleted-personas.migration";
import en from "./2026-12-24-voice-no-speech/translations.en.json";
import fr from "./2026-12-24-voice-no-speech/translations.fr.json";
import { id } from "./2026-12-24-voice-no-speech.migration";
import { migrations } from "./index";

let db: Db;
beforeEach(async () => {
  db = appMongo.db.client.db("ruxia-migrations-test");
  await db.dropDatabase();
  await db.createCollection("translations");
});

const rows = () => db.collection<{ _id: string }>("translations");

describe(id, () => {
  test("French and English name the same keys", () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(fr).sort());
  });

  test("up adds the text in both languages", async () => {
    await migrate(db, migrations);
    expect(
      await rows().findOne({ _id: "voice.errors.no-speech" }),
    ).toMatchObject({
      texts: {
        fr: fr["voice.errors.no-speech"],
        en: en["voice.errors.no-speech"],
      },
    });
  });

  test("down removes only its own text", async () => {
    await migrate(db, migrations);
    await rollback(db, migrations, { to: id });
    const total = await rows().countDocuments();
    await rollback(db, migrations, { to: conversationsDeletedPersonas.id });
    expect(await rows().countDocuments()).toBe(total - Object.keys(fr).length);
  });
});
