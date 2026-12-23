import { afterAll, describe, expect, test } from "bun:test";
import { fakeModel } from "@softistx/ai-testing";
import { appMongo } from "~/../src/config/db";
import { authApp } from "~/auth";
import { clearSocial, personOf, uniqueHandle } from "~/social";
import {
  type PersonaAnswerPorts,
  type PersonaQuestion,
  personaAnswer,
} from "./persona-answer.service";

const kit = authApp();
const usage = {
  inputTokens: 10,
  outputTokens: 5,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};

afterAll(async () => {
  await clearSocial();
  await appMongo.db.personas.raw.deleteMany({});
});

async function setup() {
  const ada = await personOf(kit, { name: "Ada", handle: uniqueHandle() });
  const group = await ada.groups.create({ name: "G", memberIds: [] });
  await ada.groupMessages.send({ groupId: group.id, body: "ça va ?" });
  const persona = await appMongo.as(ada.id).db.personas.create({
    name: "Nova",
    ownerId: ada.id,
    mature: false,
    defaultModelId: "m",
  } as never);
  const spent: string[] = [];
  const events: string[] = [];
  const ports: PersonaAnswerPorts = {
    ...ada.groupPorts,
    events: {
      ...ada.groupPorts.events,
      publish: async (_, event) => {
        events.push(event.type);
      },
    },
    models: {
      requireAvailable: async () =>
        ({ _id: "m", provider: "test", providerModel: "m" }) as never,
      firstFiltered: async () => ({ _id: "m" }) as never,
    },
    adapters: {
      adapterFor: () => fakeModel([{ text: " Oui ! ", usage }]),
    },
    spend: async (ownerId) => {
      spent.push(ownerId);
    },
    withinBudget: async () => true,
    warn: () => {},
  };
  const question: PersonaQuestion = {
    persona,
    conversationId: group.id,
    threadRootId: null,
    memberIds: [ada.id],
    personaIds: [String(persona._id)],
    adultsOnly: false,
    payerId: ada.id,
    user: "Ada",
    setting: async (names) => [`With ${names.join()}.`],
    label: "spec answer",
  };
  return { ports, question, spent, events };
}

describe("personaAnswer", () => {
  test("answers the thread, shows the typing and spends on the payer", async () => {
    const { ports, question, spent, events } = await setup();
    expect(await personaAnswer(appMongo, ports, question)).toBe("Oui !");
    expect(spent).toEqual([question.payerId]);
    expect(events.at(0)).toBe("typing");
    expect(events.at(-1)).toBe("typing");
  });

  test("stays silent with nothing to read or when not admitted", async () => {
    const { ports, question, spent } = await setup();
    for (const refusal of [
      { keep: () => false },
      { admit: async () => false },
    ]) {
      expect(
        await personaAnswer(appMongo, ports, { ...question, ...refusal }),
      ).toBe("");
    }
    expect(spent).toEqual([]);
  });
});
