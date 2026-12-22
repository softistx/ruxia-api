import { beforeEach, describe, expect, test } from "bun:test";
import { migrate } from "@softistx/mongo/migrations";
import type { Db } from "mongodb";
import { syncValidators } from "~/migrations";
import { appMongo } from "../config/db";
import { modelsSeed } from "./2026-11-25-models-seed.migration";
import { modelsShortLabels } from "./2026-12-17-models-short-labels.migration";
import { id, modelsClaude56 } from "./2027-01-17-models-claude-5-6.migration";

let db: Db;
beforeEach(async () => {
  db = appMongo.db.client.db("ruxia-migrations-test");
  await db.dropDatabase();
  await syncValidators(db);
  await migrate(db, [modelsSeed, modelsShortLabels]);
  // The persona rows below are partial: no validator on them.
  await db.command({ collMod: "personas", validator: {} });
});

const models = () => db.collection<{ _id: string }>("models");
const run = () => modelsClaude56.up({ db, session: undefined } as never);

describe(id, () => {
  test("adds Opus and Sonnet 5.6 with house names and stored prices", async () => {
    await run();
    expect(await models().findOne({ _id: "claude-sonnet-5-6" })).toMatchObject({
      provider: "anthropic",
      providerModel: "claude-sonnet-5-6",
      label: "Ruxia",
      enabled: true,
      prices: { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
      version: 0,
    });
    expect(await models().findOne({ _id: "claude-opus-5-6" })).toMatchObject({
      label: "Ruxia Pro",
      prices: { input: 4, output: 20 },
    });
  });

  test("keeps 5.5 selectable, renamed only while it wears the house name", async () => {
    await models().updateOne(
      { _id: "claude-opus-5-5" },
      { $set: { label: "Opus maison" } },
    );
    await run();
    expect(await models().findOne({ _id: "claude-sonnet-5-5" })).toMatchObject({
      label: "Ruxia 5.5",
      enabled: true,
    });
    expect(await models().findOne({ _id: "claude-opus-5-5" })).toMatchObject({
      label: "Opus maison",
    });
  });

  test("a 5.6 model inherits its counterpart's switch", async () => {
    await models().updateOne(
      { _id: "claude-sonnet-5-5" },
      { $set: { enabled: false } },
    );
    await run();
    expect(await models().findOne({ _id: "claude-sonnet-5-6" })).toMatchObject({
      enabled: false,
    });
  });

  test("moves the defaults from 5.5 to 5.6 and leaves conversations", async () => {
    await db.collection<{ _id: string }>("adminSettings").insertOne(
      {
        _id: "team",
        defaultModelId: "claude-sonnet-5-5",
        personaGeneratorModelId: "claude-opus-5-5",
      } as never,
      { bypassDocumentValidation: true },
    );
    await db.collection<{ _id: string }>("personas").insertMany(
      [
        { _id: "p1", defaultModelId: "claude-sonnet-5-5", version: 2 },
        { _id: "p2", defaultModelId: "claude-haiku-5-5", version: 0 },
      ] as never,
      { bypassDocumentValidation: true },
    );
    await db
      .collection<{ _id: string }>("conversations")
      .insertOne({ _id: "c1", modelId: "claude-sonnet-5-5" } as never, {
        bypassDocumentValidation: true,
      });
    await run();
    await run();
    expect(
      await db
        .collection<{ _id: string }>("adminSettings")
        .findOne({ _id: "team" }),
    ).toMatchObject({
      defaultModelId: "claude-sonnet-5-6",
      personaGeneratorModelId: "claude-opus-5-5",
    });
    const personas = await db
      .collection<{ _id: string }>("personas")
      .find({})
      .sort({ _id: 1 })
      .toArray();
    expect(personas).toMatchObject([
      { defaultModelId: "claude-sonnet-5-6", version: 3 },
      { defaultModelId: "claude-haiku-5-5", version: 0 },
    ]);
    expect(
      await db
        .collection<{ _id: string }>("conversations")
        .findOne({ _id: "c1" }),
    ).toMatchObject({ modelId: "claude-sonnet-5-5" });
  });
});
