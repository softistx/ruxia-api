import { describe, expect, test } from "bun:test";
import { AiError } from "@softistx/ai-core";
import { fakeModel } from "@softistx/ai-testing";
import { authApp } from "~/auth";
import { memberOf, sonnet } from "~/conversations";
import { appMongo } from "../../../config/db";
import { ModelsService, noStatuses } from "../../models";
import { SkillUseService } from "./skill-use.service";

const kit = authApp();
const models = new ModelsService(appMongo, noStatuses, () => {});

async function setup(script: Parameters<typeof fakeModel>[0] = []) {
  const ada = await memberOf(kit);
  const sage = await ada.personas.create({
    name: "Sage",
    defaultModelId: sonnet,
  });
  const conversation = await ada.conversations.start({
    personaId: String(sage._id),
  });
  const mk = (name: string) =>
    ada.skills.create({
      name,
      description: `When ${name}`,
      instructions: `Do ${name}.`,
    });
  const [a, b] = [await mk("alpha"), await mk("beta")];
  const model = fakeModel(script);
  const warnings: string[] = [];
  const service = new SkillUseService(
    appMongo,
    ada.skills,
    models,
    { adapterFor: () => model },
    sonnet,
    (m) => warnings.push(m),
    () => new Date(5_000),
  );
  return { ada, conversation, a, b, model, warnings, service };
}

describe("SkillUseService", () => {
  test("requireForced dedups and refuses an unreadable id on its path", async () => {
    const { service, a } = await setup();
    const id = String(a._id);
    expect(await service.requireForced([id, id])).toEqual([id]);
    expect(await service.requireForced(null)).toEqual([]);
    const stranger = await memberOf(kit);
    const secret = await stranger.skills.create({
      name: "x",
      description: "x",
      instructions: "x",
    });
    await expect(
      service.requireForced([id, String(secret._id)]),
    ).rejects.toMatchObject({
      extensions: { code: "validation.errors.invalid-input" },
    });
  });

  test("the cheap model picks attached skills by number; forced ones come first", async () => {
    const { service, conversation, a, b, model } = await setup([
      { object: { skills: [1] } },
    ]);
    const chosen = await service.choose({
      conversation,
      persona: { skillIds: [String(a._id), String(b._id)] },
      text: "please do it",
      forcedIds: [String(b._id)],
    });
    // b is forced, so only a is a candidate; the model picked #1 = a.
    expect(chosen.used).toEqual([
      { skillId: String(b._id), name: "beta", forced: true },
      { skillId: String(a._id), name: "alpha", forced: false },
    ]);
    expect(model.requests).toHaveLength(1);
  });

  test("no candidate or a blank text calls no model", async () => {
    const { service, conversation, a, model } = await setup();
    expect(
      (
        await service.choose({
          conversation,
          persona: { skillIds: [] },
          text: "hi",
          forcedIds: [],
        })
      ).used,
    ).toEqual([]);
    expect(
      (
        await service.choose({
          conversation,
          persona: { skillIds: [String(a._id)] },
          text: "  ",
          forcedIds: [],
        })
      ).used,
    ).toEqual([]);
    expect(model.requests).toHaveLength(0);
  });

  test("a failing choice is logged without content and gives no skill", async () => {
    const { service, conversation, a, warnings } = await setup([
      { error: new AiError("MODEL_ERROR", "secret text") },
    ]);
    const chosen = await service.choose({
      conversation,
      persona: { skillIds: [String(a._id)] },
      text: "private words",
      forcedIds: [],
    });
    expect(chosen.used).toEqual([]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).not.toContain("secret");
    expect(warnings[0]).not.toContain("private");
  });
});
