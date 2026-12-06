import { beforeEach, describe, expect, test } from "bun:test";
import { migrate, rollback } from "@softistx/mongo/migrations";
import type { Db } from "mongodb";
import { appMongo } from "../config/db";
import { voiceNoSpeech } from "./2026-12-24-voice-no-speech.migration";
import en from "./2026-12-25-models-samplers/translations.en.json";
import fr from "./2026-12-25-models-samplers/translations.fr.json";
import { id } from "./2026-12-25-models-samplers.migration";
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
    await rollback(db, migrations, { to: voiceNoSpeech.id });
    expect(await rows().countDocuments()).toBe(total - Object.keys(fr).length);
  });
});
