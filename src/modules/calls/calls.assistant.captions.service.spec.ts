import { afterAll, describe, expect, test } from "bun:test";
import { fakeModel } from "@softistx/ai-testing";
import { ObjectId } from "mongodb";
import { authApp } from "~/auth";
import { clearSocial, personOf, uniqueHandle } from "~/social";
import { appMongo } from "../../config/db";
import { AiSettingsService } from "../social/services/ai-settings.service";
import { CallAssistantCaptionsService } from "./calls.assistant.captions.service";
import { CallAssistantChatService } from "./calls.assistant.chat.service";

const kit = authApp();
const now = () => new Date();
const rooms: string[] = [];

afterAll(async () => {
  await clearSocial();
  await appMongo.db.personas.raw.deleteMany({});
  await appMongo.db.callRooms.raw.deleteMany({
    conversationId: { $in: rooms },
  });
  await appMongo.db.callTranscripts.raw.deleteMany({
    conversationId: { $in: rooms },
  });
});

async function groupInCall(assistant: object = {}) {
  const ada = await personOf(kit, { name: "Ada", handle: uniqueHandle(), now });
  const group = await ada.groups.create({ name: "G", memberIds: [] });
  rooms.push(group.id);
  const persona = await appMongo.db.personas.create({
    name: "Nova",
    ownerId: ada.id,
    type: "assistant",
    mature: false,
    defaultModelId: "m",
  } as never);
  const room = await appMongo.db.callRooms.create({
    conversationId: group.id,
    kind: "AUDIO",
    startedBy: ada.id,
    present: [ada.id],
    assistantPersonaId: String(persona._id),
    assistantBy: ada.id,
    assistantSince: new Date(),
    ...assistant,
  } as never);
  const read: string[] = [];
  const model = fakeModel([
    {
      text: "Présent.",
      usage: {
        inputTokens: 10,
        outputTokens: 5,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      },
    },
  ]);
  const tasks: Promise<unknown>[] = [];
  const chat = new CallAssistantChatService({
    mongo: appMongo,
    answering: {
      ...ada.groupPorts,
      models: {
        requireAvailable: async () =>
          ({ _id: "m", provider: "test", providerModel: "m" }) as never,
        firstFiltered: async () => ({ _id: "m" }) as never,
      },
      adapters: {
        adapterFor: () => ({
          ...model,
          stream: (input, signal) => {
            read.push(JSON.stringify(input.messages));
            return model.stream(input, signal);
          },
        }),
      },
      spend: async () => {},
      withinBudget: async () => true,
      warn: () => {},
    },
    seal: ada.groupPorts.seal,
    background: {
      run: (_name, task) => {
        tasks.push(task());
      },
    },
    optedOut: (ids) =>
      new AiSettingsService(appMongo, ada.viewer).optedOut(ids),
    groups: ada.groups,
    groupMessages: ada.groupMessages,
    direct: ada.direct,
  });
  const captions = new CallAssistantCaptionsService({
    mongo: appMongo,
    chat,
    names: ada.groupPorts.names,
    unsealLine: (_context, sealed) => sealed,
    groups: ada.groups,
    groupMessages: ada.groupMessages,
    direct: ada.direct,
  });
  let seq = 0;
  const say = async (text: string) => {
    const _id = new ObjectId();
    await appMongo.db.callTranscripts.create({
      _id,
      callId: String(room._id),
      callType: "ROOM",
      conversationId: group.id,
      speakerId: ada.id,
      seq: ++seq,
      sessionId: "s-1",
      segmentId: String(seq),
      language: "fr",
      text,
      startedAt: new Date(),
      expiresAt: new Date(Date.now() + 60_000),
    } as never);
    const line = {
      callId: String(room._id),
      callType: "ROOM" as const,
      conversationId: group.id,
      speakerId: ada.id,
      lineId: String(_id),
      text,
    };
    const called = await captions.heard(line);
    await Promise.all(tasks);
    return called;
  };
  const answers = () =>
    appMongo.db.directMessages.findMany({
      filter: { conversationId: group.id, personaId: String(persona._id) },
      limit: 10,
    });
  return { ada, persona, say, answers, read };
}

describe("CallAssistantCaptionsService", () => {
  test("answers in writing a sentence naming it, reading the last ten", async () => {
    const t = await groupInCall();
    for (let n = 0; n < 11; n++) expect(await t.say(`phrase ${n}.`)).toBeNull();
    expect(await t.say("Nova, tu es là ?")).toBe(String(t.persona._id));
    const [answer] = await t.answers();
    expect(answer).toMatchObject({ personaName: "Nova", senderId: t.ada.id });
    const prompt = t.read[0] ?? "";
    expect(prompt).toContain("phrase 10.");
    expect(prompt).toContain("phrase 2.");
    expect(prompt).not.toContain("phrase 1.");
  });

  test("leaves a voiced or silent assistant alone", async () => {
    for (const state of [
      { assistantVoice: true },
      { assistantWrites: false },
    ]) {
      const t = await groupInCall(state);
      expect(await t.say("Nova, tu es là ?")).toBeNull();
    }
  });

  test("gives no answer to a speaker who refused AI", async () => {
    const t = await groupInCall();
    await new AiSettingsService(appMongo, t.ada.viewer).update({
      allowProcessing: false,
    });
    await t.say("Nova ?");
    expect(await t.answers()).toEqual([]);
  });
});
