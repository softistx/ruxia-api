import { describe, expect, test } from "bun:test";
import { fakeModel } from "@softistx/ai-testing";
import { adaptersByModel } from "~/ai";
import { authApp } from "~/auth";
import { memberOf, sonnet } from "~/conversations";

const kit = authApp();
const usage = {
  inputTokens: 10,
  outputTokens: 5,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};

// A conversation with a persona of the given kind and one send; answers what
// the model was sent for it.
async function sent(persona: { roleplay?: boolean }, text: string) {
  const model = fakeModel([{ text: "ok", usage }]);
  const ada = await memberOf(kit, {
    adapters: adaptersByModel({ [sonnet]: model }),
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
  const run = await ada.runs.send({
    conversationId: String(conversation._id),
    text,
  });
  await ada.runtime.settled(run.runId);
  const request = model.requests.at(-1);
  return {
    system: request?.system?.[0]?.text ?? "",
    messages: JSON.stringify(request?.messages),
  };
}

describe("a run with the roleplay convention", () => {
  test("a persona with the switch carries the block and hides the member's thoughts", async () => {
    const { system, messages } = await sent(
      { roleplay: true },
      "Hello ((secret))",
    );
    expect(system).toContain("Roleplay convention.");
    expect(system).toContain("*Lea smiles and sits down.*");
    expect(messages).not.toContain("secret");
  });

  test("a plain assistant gets neither: the text goes as written", async () => {
    const { system, messages } = await sent({}, "Hello ((secret))");
    expect(system).not.toContain("Roleplay convention.");
    expect(messages).toContain("((secret))");
  });
});
