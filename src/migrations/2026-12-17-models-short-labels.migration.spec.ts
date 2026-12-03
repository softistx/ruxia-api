import { beforeEach, describe, expect, test } from "bun:test";
import { migrate } from "@softistx/mongo/migrations";
import type { Db } from "mongodb";
import { appMongo } from "../config/db";
import {
  id,
  modelsShortLabels,
} from "./2026-12-17-models-short-labels.migration";

let db: Db;
beforeEach(async () => {
  db = appMongo.db.client.db("ruxia-migrations-test");
  await db.dropDatabase();
});

const models = () => db.collection("models");
const labelOf = async (_id: string) =>
  (await models().findOne({ _id: _id as never }))?.["label"];

describe(id, () => {
  test("up gives a generated label its house name, keeps a renamed one, and runs twice", async () => {
    const raw =
      "hf.co/o/Huihui-Mistral-Small-3.2-24B-Instruct-2506-abliterated-GGUF:Q4_K_M";
    await models().insertMany([
      {
        _id: "raw" as never,
        provider: "ollama",
        providerModel: raw,
        label: raw,
      },
      {
        _id: "renamed" as never,
        provider: "ollama",
        providerModel: raw,
        label: "My name",
      },
      {
        _id: "claude" as never,
        provider: "anthropic",
        providerModel: "claude-x",
        label: "claude-x",
      },
      {
        _id: "seed" as never,
        provider: "anthropic",
        providerModel: "claude-sonnet-5-5",
        label: "Claude Sonnet 5.5",
      },
      {
        _id: "seedRenamed" as never,
        provider: "anthropic",
        providerModel: "claude-sonnet-5-5",
        label: "Mon Sonnet",
      },
    ]);
    await migrate(db, [modelsShortLabels]);
    expect(await labelOf("raw")).toBe("Ruxia Libre+");
    expect(await labelOf("renamed")).toBe("My name");
    expect(await labelOf("claude")).toBe("claude x");
    expect(await labelOf("seed")).toBe("Ruxia");
    expect(await labelOf("seedRenamed")).toBe("Mon Sonnet");
    await models().updateOne(
      { _id: "raw" as never },
      { $set: { label: "Mine" } },
    );
    await migrate(db, [modelsShortLabels]);
    expect(await labelOf("raw")).toBe("Mine");
  });
});
