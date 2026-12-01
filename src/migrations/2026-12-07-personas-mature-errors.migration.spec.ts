import { beforeEach, describe, expect, test } from "bun:test";
import { migrate, rollback } from "@softistx/mongo/migrations";
import type { Db } from "mongodb";
import { appMongo } from "../config/db";
import { authErrors } from "./2026-11-25-auth-errors.migration";
import { baselineTexts } from "./2026-11-25-baseline-texts.migration";
import { membersErrors } from "./2026-11-25-members-errors.migration";
import { modelsErrors } from "./2026-11-25-models-errors.migration";
import { modelsSeed } from "./2026-11-25-models-seed.migration";
import { personasErrors } from "./2026-11-25-personas-errors.migration";
import { conversationsErrors } from "./2026-11-26-conversations-errors.migration";
import { messagesErrors } from "./2026-11-27-messages-errors.migration";
import { budgetsErrors } from "./2026-11-28-budgets-errors.migration";
import { attachmentsErrors } from "./2026-11-29-attachments-errors.migration";
import { memoryErrors } from "./2026-11-30-memory-errors.migration";
import { projectsErrors } from "./2026-12-01-projects-errors.migration";
import { mcpServersErrors } from "./2026-12-02-mcp-servers-errors.migration";
import { artifactsErrors } from "./2026-12-03-artifacts-errors.migration";
import { voiceErrors } from "./2026-12-04-voice-errors.migration";
import { adminErrors } from "./2026-12-05-admin-errors.migration";
import { attachmentsPdfErrors } from "./2026-12-06-attachments-pdf-errors.migration";
import en from "./2026-12-07-personas-mature-errors/translations.en.json";
import fr from "./2026-12-07-personas-mature-errors/translations.fr.json";
import {
  id,
  personasMatureErrors,
} from "./2026-12-07-personas-mature-errors.migration";

const list = [
  baselineTexts,
  authErrors,
  membersErrors,
  modelsErrors,
  modelsSeed,
  personasErrors,
  conversationsErrors,
  messagesErrors,
  budgetsErrors,
  attachmentsErrors,
  memoryErrors,
  projectsErrors,
  mcpServersErrors,
  artifactsErrors,
  voiceErrors,
  adminErrors,
  attachmentsPdfErrors,
  personasMatureErrors,
];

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
    await migrate(db, list);
    expect(
      await rows().findOne({ _id: "personas.errors.mature-age-required" }),
    ).toMatchObject({
      texts: {
        fr: fr["personas.errors.mature-age-required" as keyof typeof fr],
        en: en["personas.errors.mature-age-required" as keyof typeof en],
      },
    });
  });

  test("up gives an older persona and member the new fields", async () => {
    await db
      .collection("personas")
      .insertOne({ _id: "p" as never, name: "Old" });
    await db.collection("members").insertOne({ _id: "m" as never });
    await migrate(db, list);
    expect(
      await db.collection("personas").findOne({ _id: "p" as never }),
    ).toMatchObject({
      type: "assistant",
      mature: false,
      traits: [],
      gallery: [],
      coverKey: null,
    });
    expect(
      await db.collection("members").findOne({ _id: "m" as never }),
    ).toMatchObject({
      adultConfirmedAt: null,
    });
  });

  test("down removes only its own texts", async () => {
    await migrate(db, list);
    const total = await rows().countDocuments();
    await rollback(db, list, { to: attachmentsPdfErrors.id });
    expect(await rows().countDocuments()).toBe(total - Object.keys(fr).length);
  });
});
