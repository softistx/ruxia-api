import { describe, expect, test } from "bun:test";
import { fakeModel } from "@softistx/ai-testing";
import { adaptersByModel } from "~/ai";
import { authApp } from "~/auth";
import { ask, memberOf, sonnet } from "~/conversations";
import { appMongo } from "../../../config/db";
import { STAGE_BLOCKS } from "../../personas";

const kit = authApp();
const refused = (code: string) => ({ extensions: { code } });
const usage = {
  inputTokens: 10,
  outputTokens: 5,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};

// A member with a companion (or an assistant) and one conversation; the model
// answers `script` in turn, replies and judgements alike.
async function setup(
  script: string[],
  persona: Record<string, unknown> = { type: "COMPANION" },
) {
  const model = fakeModel(script.map((text) => ({ text, usage })));
  const warnings: string[] = [];
  const ada = await memberOf(kit, {
    adapters: adaptersByModel({ [sonnet]: model }),
    warn: (message) => warnings.push(message),
  });
  const created = await ada.personas.create({
    name: "Lea",
    defaultModelId: sonnet,
    description: "Be kind.",
    ...persona,
  });
  const conversation = await ada.conversations.start({
    personaId: String(created._id),
  });
  const id = String(conversation._id);
  const stored = async () => (await ada.conversations.find(id)).relationship;
  return { ada, model, id, stored, warnings };
}

async function sendMany(
  ada: Awaited<ReturnType<typeof setup>>["ada"],
  id: string,
  count: number,
) {
  for (let turn = 1; turn <= count; turn += 1) {
    await ask(kit, ada, id, `Message ${turn}`);
  }
}

describe("the relationship's progression", () => {
  test("nothing is judged before the 4th member message", async () => {
    const { ada, id, stored, model } = await setup(["a", "b", "c"]);
    await sendMany(ada, id, 3);
    expect(model.requests).toHaveLength(3);
    expect(await stored()).toBeNull();
  });

  test("the 4th message is judged and a +1 is kept", async () => {
    const { ada, id, stored, model } = await setup([
      "a",
      "b",
      "c",
      "d",
      '{"delta": 1}',
    ]);
    await sendMany(ada, id, 4);
    expect(model.requests).toHaveLength(5);
    expect(await stored()).toMatchObject({
      stage: "meeting",
      score: 1,
      changes: [],
    });
  });

  test("a score of 3 moves up one stage and the change is kept", async () => {
    const { ada, id, stored } = await setup([
      "a",
      "b",
      "c",
      "d",
      '{"delta":1}',
    ]);
    await appMongo.db.conversations.raw.updateOne(
      { _id: (await ada.conversations.find(id))._id },
      {
        $set: {
          relationship: {
            stage: "meeting",
            score: 2,
            updatedAt: new Date(1),
            changes: [],
          },
        },
      },
    );
    await sendMany(ada, id, 4);
    const state = await stored();
    expect(state).toMatchObject({ stage: "acquaintance", score: 0 });
    expect(state?.changes).toHaveLength(1);
    expect(state?.changes[0]).toMatchObject({
      from: "meeting",
      to: "acquaintance",
    });
  });

  test("an answer that is not a delta changes nothing", async () => {
    const { ada, id, stored } = await setup(["a", "b", "c", "d", "no idea"]);
    await sendMany(ada, id, 4);
    expect(await stored()).toBeNull();
  });

  test("a failing judgement is logged and the reply stays", async () => {
    const { ada, id, stored, warnings } = await setup(["a", "b", "c", "d"]);
    await sendMany(ada, id, 4);
    expect(await stored()).toBeNull();
    expect(warnings.join(" ")).toContain("relationship");
  });

  test("an assistant is never judged", async () => {
    const { ada, id, model } = await setup(["a", "b", "c", "d"], {
      type: "ASSISTANT",
    });
    await sendMany(ada, id, 4);
    expect(model.requests).toHaveLength(4);
  });
});

describe("the prompt of an evolving relationship", () => {
  test("carries the stage, the circumstances and the reminder", async () => {
    const { ada, id, model } = await setup(["a"], {
      type: "COMPANION",
      relationshipStart: "CLOSENESS",
    });
    await ask(kit, ada, id, "Hello");
    const system = model.requests[0]?.system?.[0]?.text ?? "";
    expect(system).toContain(STAGE_BLOCKS.closeness.slice(0, 22));
    expect(system).toContain("Circumstances. It is now");
  });

  test("a persona whose relationship does not evolve gets no stage", async () => {
    const { ada, id, model } = await setup(["a"], {
      type: "COMPANION",
      relationshipEvolves: false,
    });
    await ask(kit, ada, id, "Hello");
    const system = model.requests[0]?.system?.[0]?.text ?? "";
    expect(system).not.toContain(STAGE_BLOCKS.meeting.slice(0, 22));
  });
});

describe("resetting the relationship", () => {
  test("starts over at the persona's start stage", async () => {
    const { ada, id, stored } = await setup(
      ["a", "b", "c", "d", '{"delta":1}'],
      {
        type: "COMPANION",
        relationshipStart: "CLOSENESS",
      },
    );
    await sendMany(ada, id, 4);
    expect(await stored()).toMatchObject({ stage: "closeness", score: 1 });
    await ada.relationship.reset(id);
    expect(await stored()).toBeNull();
  });

  test("is refused when the relationship does not evolve", async () => {
    const { ada, id } = await setup([], {
      type: "COMPANION",
      relationshipEvolves: false,
    });
    await expect(ada.relationship.reset(id)).rejects.toMatchObject(
      refused("conversations.errors.relationship-off"),
    );
  });

  test("is refused for someone else's conversation", async () => {
    const { id } = await setup([]);
    const bob = await memberOf(kit);
    await expect(bob.relationship.reset(id)).rejects.toMatchObject(
      refused("conversations.errors.not-found"),
    );
  });
});
