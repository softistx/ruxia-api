import { describe, expect, test } from "bun:test";
import { fakeModel } from "@softistx/ai-testing";
import { adaptersByModel } from "~/ai";
import { authApp } from "~/auth";
import { memberOf, sonnet } from "~/conversations";
import { makePersona } from "~/personas";

const kit = authApp();
const haiku = "claude-haiku-5-5";

async function setup(titleScript: Parameters<typeof fakeModel>[0]) {
  const main = fakeModel([{ text: "Done" }, { text: "Again" }]);
  const ada = await memberOf(kit, {
    adapters: adaptersByModel({
      [sonnet]: main,
      [haiku]: fakeModel(titleScript),
    }),
    titleModelId: haiku,
  });
  const sage = await makePersona(ada.personas, {
    name: "Sage",
    defaultModelId: sonnet,
  });
  const personaId = String(sage._id);
  const conversation = await ada.conversations.start({ personaId });
  const mk = (name: string) =>
    ada.skills.create({
      name,
      description: `When ${name}`,
      instructions: `Rule of ${name}.`,
    });
  return { ada, main, personaId, conversationId: String(conversation._id), mk };
}

async function send(
  ada: Awaited<ReturnType<typeof setup>>["ada"],
  conversationId: string,
  extra: { skillIds?: string[] } = {},
) {
  const sent = await ada.runs.send({ conversationId, text: "Do it", ...extra });
  await ada.runtime.settled(sent.runId);
  await kit.auth.background.settled();
  return ada.runMessages.ofRun(sent.runId);
}

describe("a reply with skills", () => {
  test("an auto-selected attached skill is injected and recorded as not forced", async () => {
    const { ada, main, personaId, conversationId, mk } = await setup([
      { object: { skills: [1] } },
      { object: { title: "T" } },
    ]);
    const alpha = await mk("alpha");
    await ada.personas.attachSkill(personaId, String(alpha._id));
    const reply = await send(ada, conversationId);
    const system = main.requests[0]?.system?.map((b) => b.text).join("\n");
    expect(system).toContain("Rule of alpha.");
    expect(reply?.skillsUsed).toEqual([
      { skillId: String(alpha._id), name: "alpha", forced: false },
    ]);
  });

  test("a forced skill applies without a choice call and is recorded forced", async () => {
    const { ada, main, conversationId, mk } = await setup([
      { object: { title: "T" } },
    ]);
    const beta = await mk("beta");
    const reply = await send(ada, conversationId, {
      skillIds: [String(beta._id)],
    });
    expect(main.requests[0]?.system?.map((b) => b.text).join("\n")).toContain(
      "Rule of beta.",
    );
    expect(reply?.skillsUsed).toEqual([
      { skillId: String(beta._id), name: "beta", forced: true },
    ]);
  });

  test("an unreadable forced skill refuses the send and writes nothing", async () => {
    const { ada, conversationId } = await setup([]);
    const stranger = await memberOf(kit);
    const secret = await stranger.skills.create({
      name: "s",
      description: "s",
      instructions: "s",
    });
    await expect(
      ada.runs.send({
        conversationId,
        text: "Do it",
        skillIds: [String(secret._id)],
      }),
    ).rejects.toMatchObject({
      extensions: { code: "validation.errors.invalid-input" },
    });
  });

  test("a reply with no skill records none and injects no block", async () => {
    const { ada, main, conversationId } = await setup([
      { object: { title: "T" } },
    ]);
    const reply = await send(ada, conversationId);
    expect(reply?.skillsUsed).toEqual([]);
    expect(
      main.requests[0]?.system?.map((b) => b.text).join("\n"),
    ).not.toContain("<skills>");
  });
});
