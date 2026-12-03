import { beforeEach, describe, expect, test } from "bun:test";
import { migrate, rollback } from "@softistx/mongo/migrations";
import type { Db } from "mongodb";
import { appMongo } from "../config/db";
import templates from "./2026-12-22-generation-templates/templates.json";
import {
  generationTemplates,
  id,
} from "./2026-12-22-generation-templates.migration";
import { migrations } from "./index";

const list = migrations.slice(0, migrations.indexOf(generationTemplates) + 1);
const before = list.at(-2);

let db: Db;
beforeEach(async () => {
  db = appMongo.db.client.db("ruxia-migrations-test");
  await db.dropDatabase();
  await db.createCollection("translations");
});

const rows = () =>
  db.collection<{ slug: string; ownerId: null; kind: string }>(
    "generationTemplates",
  );

describe(id, () => {
  test("each template names both languages", () => {
    for (const template of templates) {
      expect(template.labels.fr).not.toBe("");
      expect(template.labels.en).not.toBe("");
      expect(template.prompts.fr).not.toBe("");
      expect(template.prompts.en).not.toBe("");
    }
  });

  test("up adds the five provided templates, and the profile photo one is an image prompt", async () => {
    await migrate(db, list);
    expect(await rows().countDocuments({ ownerId: null })).toBe(5);
    expect(
      await rows().findOne({ slug: "profile-photo-prompt" }),
    ).toMatchObject({ kind: "image-prompt" });
  });

  test("a replay leaves a changed template as it is", async () => {
    await migrate(db, list);
    await rows().updateOne({ slug: "bio" }, { $set: { kind: "image-prompt" } });
    await migrate(db, list);
    expect(await rows().findOne({ slug: "bio" })).toMatchObject({
      kind: "image-prompt",
    });
    expect(await rows().countDocuments()).toBe(5);
  });

  test("down removes the provided templates", async () => {
    await migrate(db, list);
    await rollback(db, list, { to: before?.id as string });
    expect(await rows().countDocuments()).toBe(0);
  });
});
