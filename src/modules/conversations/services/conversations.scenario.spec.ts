import { describe, expect, test } from "bun:test";
import { fakeModel } from "@softistx/ai-testing";
import { adaptersByModel } from "~/ai";
import { authApp } from "~/auth";
import { memberOf, sonnet } from "~/conversations";

const kit = authApp();
const refused = (code: string) => ({ extensions: { code } });
const usage = {
  inputTokens: 10,
  outputTokens: 5,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};

async function sage(ada: Awaited<ReturnType<typeof memberOf>>) {
  const created = await ada.personas.create({
    name: "Sage",
    defaultModelId: sonnet,
    description: "Be kind.",
  });
  return ada.personas.update(String(created._id), {
    scenario: "A quiet library.",
  });
}

describe("ConversationsService: the conversation's own scenario", () => {
  test("two conversations of one persona hold different scenarios, the persona untouched", async () => {
    const ada = await memberOf(kit);
    const persona = await sage(ada);
    const personaId = String(persona._id);
    const plain = await ada.conversations.start({ personaId });
    const scened = await ada.conversations.start({
      personaId,
      scenario: "  At {{char}}'s harbour.  ",
    });
    expect(plain.scenario).toBeNull();
    expect(scened.scenario).toBe("At {{char}}'s harbour.");
    const own = await ada.conversations.setScenario(
      String(plain._id),
      "A rooftop.",
    );
    expect(own.scenario).toBe("A rooftop.");
    expect((await ada.conversations.find(String(scened._id))).scenario).toBe(
      "At {{char}}'s harbour.",
    );
    expect((await ada.personas.find(personaId)).scenario).toBe(
      "A quiet library.",
    );
  });

  test("a blank or null scenario clears it, and a blank one at the start is none", async () => {
    const ada = await memberOf(kit);
    const personaId = String((await sage(ada))._id);
    const started = await ada.conversations.start({
      personaId,
      scenario: "   ",
    });
    expect(started.scenario).toBeNull();
    const id = String(started._id);
    await ada.conversations.setScenario(id, "A rooftop.");
    expect((await ada.conversations.setScenario(id, "  ")).scenario).toBeNull();
    await ada.conversations.setScenario(id, "A rooftop.");
    expect((await ada.conversations.setScenario(id, null)).scenario).toBeNull();
  });

  test("only the owner edits it; another member and the unknown get not-found", async () => {
    const ada = await memberOf(kit);
    const bea = await memberOf(kit);
    const personaId = String((await sage(ada))._id);
    const id = String((await ada.conversations.start({ personaId }))._id);
    for (const [who, target] of [
      [bea, id],
      [ada, "junk"],
    ] as const) {
      await expect(
        who.conversations.setScenario(target, "Mine."),
      ).rejects.toMatchObject(refused("conversations.errors.not-found"));
    }
    expect((await ada.conversations.find(id)).scenario).toBeNull();
  });
});

describe("a run's system prompt and the scenario", () => {
  test("uses the conversation's scenario, then the persona's again once cleared, following its changes", async () => {
    const model = fakeModel([
      { text: "one", usage },
      { text: "two", usage },
      { text: "three", usage },
    ]);
    const ada = await memberOf(kit, {
      adapters: adaptersByModel({ [sonnet]: model }),
    });
    const persona = await sage(ada);
    const id = String(
      (
        await ada.conversations.start({
          personaId: String(persona._id),
          scenario: "At {{char}}'s harbour.",
        })
      )._id,
    );
    const system = async (text: string) => {
      const sent = await ada.runs.send({ conversationId: id, text });
      await ada.runtime.settled(sent.runId);
      return model.requests.at(-1)?.system?.[0]?.text;
    };
    expect(await system("a")).toBe(
      "You are Sage.\nBe kind.\nScenario:\nAt Sage's harbour.",
    );
    await ada.conversations.setScenario(id, null);
    await ada.personas.update(String(persona._id), {
      scenario: "A busy market.",
    });
    expect(await system("b")).toBe(
      "You are Sage.\nBe kind.\nScenario:\nA busy market.",
    );
    expect((await ada.personas.find(String(persona._id))).scenario).toBe(
      "A busy market.",
    );
  });
});
