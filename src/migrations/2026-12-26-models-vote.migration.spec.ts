import { beforeEach, describe, expect, test } from "bun:test";
import { migrate } from "@softistx/mongo/migrations";
import type { Db } from "mongodb";
import { appMongo } from "../config/db";
import { id, modelsVote } from "./2026-12-26-models-vote.migration";

const libre = "ollama:hf.co/TheDrummer/Cydonia-24B-v4.3-GGUF:Q6_K";
const librePlus =
  "ollama:hf.co/llmfan46/gemma-4-31B-it-uncensored-heretic-v2-GGUF:Q4_K_M";
const qwen = "ollama:qwen3.8:27b";

let db: Db;
beforeEach(async () => {
  db = appMongo.db.client.db("ruxia-migrations-test");
  await db.dropDatabase();
});

const models = () => db.collection<{ _id: string }>("models");

describe(id, () => {
  test("up inserts the missing winners and updates the existing models", async () => {
    await models().insertMany([
      {
        _id: qwen,
        provider: "ollama",
        providerModel: "qwen3.8:27b",
        label: "Ruxia Libre",
        capabilities: ["tools"],
        enabled: true,
        samplers: { temperature: 0.7 },
      } as never,
      {
        _id: "claude-haiku-5-5",
        provider: "anthropic",
        providerModel: "claude-haiku-5-5",
        label: "Ruxia Rapide",
        unfiltered: true,
      } as never,
    ]);
    await migrate(db, [modelsVote]);
    expect(await models().findOne({ _id: libre })).toMatchObject({
      provider: "ollama",
      providerModel: "hf.co/TheDrummer/Cydonia-24B-v4.3-GGUF:Q6_K",
      label: "Ruxia Libre",
      enabled: true,
      unfiltered: true,
      promptNote: expect.stringContaining("speech"),
    });
    expect(await models().findOne({ _id: librePlus })).toMatchObject({
      label: "Ruxia Libre+",
      enabled: true,
      unfiltered: true,
      promptNote: expect.stringContaining("((thought))"),
    });
    expect(await models().findOne({ _id: qwen })).toMatchObject({
      label: "Qwen 3.8 27B",
      enabled: false,
      capabilities: ["tools"],
      samplers: { temperature: 0.7 },
    });
    expect(await models().findOne({ _id: "claude-haiku-5-5" })).toMatchObject({
      label: "Ruxia Rapide",
      unfiltered: false,
    });
    expect(await models().countDocuments({ provider: "ollama" })).toBe(5);
  });

  test("a second run changes nothing, and a later admin choice stays", async () => {
    await migrate(db, [modelsVote]);
    const total = await models().countDocuments();
    await models().updateOne({ _id: libre }, { $set: { enabled: false } });
    await migrate(db, [modelsVote]);
    expect(await models().countDocuments()).toBe(total);
    expect(await models().findOne({ _id: libre })).toMatchObject({
      enabled: false,
    });
  });
});
