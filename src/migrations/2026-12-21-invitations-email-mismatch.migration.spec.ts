import { beforeEach, describe, expect, test } from "bun:test";
import { migrate, rollback } from "@softistx/mongo/migrations";
import type { Db } from "mongodb";
import { appMongo } from "../config/db";
import { baselineTexts } from "./2026-11-25-baseline-texts.migration";
import en from "./2026-12-21-invitations-email-mismatch/translations.en.json";
import fr from "./2026-12-21-invitations-email-mismatch/translations.fr.json";
import {
  id,
  invitationsEmailMismatch,
} from "./2026-12-21-invitations-email-mismatch.migration";

const list = [baselineTexts, invitationsEmailMismatch];
const KEY = "invitations.errors.email-mismatch";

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

  test("up adds the message in both languages", async () => {
    await migrate(db, list);
    expect(await rows().findOne({ _id: KEY })).toMatchObject({
      texts: {
        fr: fr[KEY as keyof typeof fr],
        en: en[KEY as keyof typeof en],
      },
    });
  });

  test("down removes only its own texts", async () => {
    await migrate(db, list);
    const total = await rows().countDocuments();
    await rollback(db, list, { to: baselineTexts.id });
    expect(await rows().countDocuments()).toBe(total - Object.keys(fr).length);
    expect(await rows().findOne({ _id: KEY })).toBeNull();
  });
});
