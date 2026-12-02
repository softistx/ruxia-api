import { beforeEach, describe, expect, test } from "bun:test";
import { migrate } from "@softistx/mongo/migrations";
import type { Db } from "mongodb";
import { syncValidators } from "~/migrations";
import { appMongo } from "../config/db";
import {
  id,
  mergedDescription,
  personasDescription,
} from "./2026-12-09-personas-description.migration";

let db: Db;
beforeEach(async () => {
  db = appMongo.db.client.db("ruxia-migrations-test");
  await db.dropDatabase();
  await syncValidators(db);
});

const rows = () => db.collection("personas");

describe("mergedDescription", () => {
  test("writes the fields in order as labelled paragraphs, skipping empty ones", () => {
    expect(
      mergedDescription({
        role: " Sailor ",
        traits: ["kind", " ", "witty"],
        interests: [],
        story: null,
        speakingStyle: "Short.",
        pronouns: "she/her",
        personality: "Be brief.",
      }),
    ).toBe(
      "Role: Sailor\n\nTraits: kind, witty\n\nSpeaking style: Short.\n\nPronouns: she/her\n\nInstructions: Be brief.",
    );
  });

  test("appends after an existing description", () => {
    expect(mergedDescription({ description: "Hi.", role: "Sailor" })).toBe(
      "Hi.\n\nRole: Sailor",
    );
  });

  test("a persona with nothing to merge keeps its description", () => {
    expect(mergedDescription({ description: "Hi.", traits: [] })).toBe("Hi.");
  });
});

describe(id, () => {
  test("up merges the old fields into the description and removes them", async () => {
    await rows().insertOne(
      {
        _id: "p" as never,
        name: "Old",
        role: "Sailor",
        traits: ["kind"],
        interests: [],
        story: "By the sea.",
        speakingStyle: null,
        pronouns: null,
        personality: "Be brief.",
      },
      { bypassDocumentValidation: true },
    );
    await migrate(db, [personasDescription]);
    const after = await rows().findOne({ _id: "p" as never });
    expect(after).toMatchObject({
      description:
        "Role: Sailor\n\nTraits: kind\n\nStory: By the sea.\n\nInstructions: Be brief.",
      scenario: "",
    });
    for (const field of [
      "role",
      "traits",
      "interests",
      "story",
      "speakingStyle",
      "pronouns",
      "personality",
    ]) {
      expect(after).not.toHaveProperty(field);
    }
  });

  test("running it twice changes nothing", async () => {
    await rows().insertOne(
      {
        _id: "p" as never,
        name: "Old",
        role: "Sailor",
        personality: "",
      },
      { bypassDocumentValidation: true },
    );
    await migrate(db, [personasDescription]);
    const once = await rows().findOne({ _id: "p" as never });
    await personasDescription.up({ db, session: undefined } as never);
    expect(await rows().findOne({ _id: "p" as never })).toEqual(once);
  });

  test("a persona already on the new shape is left alone", async () => {
    await rows().insertOne(
      {
        _id: "n" as never,
        name: "New",
        description: "Hello.",
        scenario: "A pier.",
      },
      { bypassDocumentValidation: true },
    );
    await migrate(db, [personasDescription]);
    expect(await rows().findOne({ _id: "n" as never })).toMatchObject({
      description: "Hello.",
      scenario: "A pier.",
    });
  });
});
