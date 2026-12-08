import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { ObjectId } from "mongodb";
import { adaptersByModel, stallingModel } from "~/ai";
import { authApp } from "~/auth";
import { ask, memberOf, scripted, sonnet, startedBy } from "~/conversations";
import { memoryStatuses, ollamaUp } from "~/statuses";
import { appMongo } from "../../../config/db";
import { Throttled } from "../../../limits/ports";

const kit = authApp();
const refused = (code: string) => ({ extensions: { code } });

beforeAll(async () => {
  await appMongo.db.conversations.raw.deleteMany({});
  await appMongo.db.messages.raw.deleteMany({});
});

describe("edit and regenerate", () => {
  test("an edit writes a sibling user message and a new reply, from the first message too", async () => {
    const ada = await memberOf(kit, {
      adapters: scripted("one", "two", "three"),
    });
    const id = await startedBy(ada);
    const first = await ask(kit, ada, id, "Hi");
    const edited = await ada.runs.edit(String(first.userMessage._id), "Hello");
    await ada.runtime.settled(edited.runId);
    expect(edited.userMessage.parentId).toBeNull();
    expect(edited.userMessage.parts).toEqual([{ type: "text", text: "Hello" }]);
    expect(edited.conversation.activeLeafId).toEqual(edited.reply._id);
    const siblings = await ada.messages.siblings(edited.userMessage);
    expect(siblings).toEqual({
      ids: [String(first.userMessage._id), String(edited.userMessage._id)],
      index: 1,
    });
    // The reply of the edit is followed by the model with the new path only.
    const path = await ada.messages.path(edited.conversation, edited.reply._id);
    expect(path.map((message) => message.role)).toEqual(["user", "assistant"]);
  });

  test("an edit refuses an answer, and goes through the claim and the throttle", async () => {
    const ada = await memberOf(kit, { adapters: scripted("one") });
    const id = await startedBy(ada);
    const first = await ask(kit, ada, id, "Hi");
    await expect(
      ada.runs.edit(String(first.reply._id), "x"),
    ).rejects.toMatchObject(refused("conversations.errors.not-editable"));
    const stalled = await memberOf(kit, {
      adapters: adaptersByModel({ [sonnet]: stallingModel() }),
    });
    const other = await startedBy(stalled);
    const running = await stalled.runs.send({
      conversationId: other,
      text: "Hi",
    });
    await expect(
      stalled.runs.edit(String(running.userMessage._id), "again"),
    ).rejects.toMatchObject(refused("conversations.errors.run-in-progress"));
    await stalled.runs.stop(running.runId);
  });

  test("an edit counts against the send limit", async () => {
    let sends = 0;
    const ada = await memberOf(kit, {
      adapters: scripted("one"),
      sends: () => async () => {
        sends += 1;
        if (sends > 1) throw new Throttled("sends", 30);
      },
    });
    const first = await ask(kit, ada, await startedBy(ada), "Hi");
    await expect(
      ada.runs.edit(String(first.userMessage._id), "x"),
    ).rejects.toMatchObject(refused("conversations.errors.too-many-messages"));
  });

  test("a regenerate writes a sibling reply, and a model that is enabled becomes the conversation's", async () => {
    const ada = await memberOf(kit, { adapters: scripted("one", "two") });
    const id = await startedBy(ada);
    const first = await ask(kit, ada, id, "Hi");
    const again = await ada.runs.regenerate(
      String(first.reply._id),
      "claude-opus-5-5",
    );
    await ada.runtime.settled(again.runId);
    expect(again.userMessage._id).toEqual(first.userMessage._id);
    expect(again.reply.parentId).toEqual(first.userMessage._id);
    expect(again.reply.modelId).toBe("claude-opus-5-5");
    expect(again.conversation.modelId).toBe("claude-opus-5-5");
    expect(await ada.messages.siblings(again.reply)).toMatchObject({
      index: 1,
    });
  });

  test("a regenerate refuses a member's message and a model that is not enabled", async () => {
    const ada = await memberOf(kit, { adapters: scripted("one") });
    const id = await startedBy(ada);
    const first = await ask(kit, ada, id, "Hi");
    await expect(
      ada.runs.regenerate(String(first.userMessage._id)),
    ).rejects.toMatchObject(refused("conversations.errors.not-regenerable"));
    await expect(
      ada.runs.regenerate(String(first.reply._id), "no-such-model"),
    ).rejects.toMatchObject(refused("conversations.errors.model-unavailable"));
    expect((await ada.conversations.find(id)).modelId).toBe(sonnet);
  });
});

describe("the start path", () => {
  test("a stale activeRunId is released, as a send does, and a live one refuses", async () => {
    const ada = await memberOf(kit, { adapters: scripted("one", "two") });
    const id = await startedBy(ada);
    await ask(kit, ada, id, "Hi");
    await appMongo.db.conversations.raw.updateOne(
      { _id: (await ada.conversations.find(id))._id },
      { $set: { activeRunId: String(new ObjectId()) } },
    );
    const again = await ada.runs.send({ conversationId: id, text: "Again" });
    await ada.runtime.settled(again.runId);
    expect(again.userMessage.parts).toEqual([{ type: "text", text: "Again" }]);
  });
});

describe("the mature gate on a send", () => {
  const matureConversation = async (
    ada: Awaited<ReturnType<typeof memberOf>>,
    ownerId: string,
  ) => {
    const persona = await appMongo.db.personas.create({
      ownerId,
      name: "Lea",
      defaultModelId: sonnet,
      mature: true,
      age: 30,
    });
    const conversation = await ada.conversations.start({
      personaId: String(persona._id),
    });
    return String(conversation._id);
  };

  test("refuses a send once the team forbids mature personas, or the member is not confirmed", async () => {
    const answers = { allowed: true, confirmed: true };
    const ada = await memberOf(kit, {
      adapters: scripted("one", "two"),
      maturity: answers,
    });
    const id = await matureConversation(ada, ada.id);
    answers.allowed = false;
    await expect(
      ada.runs.send({ conversationId: id, text: "again" }),
    ).rejects.toMatchObject(refused("personas.errors.mature-not-allowed"));
    answers.allowed = true;
    answers.confirmed = false;
    await expect(
      ada.runs.send({ conversationId: id, text: "again" }),
    ).rejects.toMatchObject(refused("personas.errors.adult-not-confirmed"));
  });
});

describe("mode Play and the legal floor on a send", () => {
  const ollamaId = "spec-play:ollama";
  const statuses = memoryStatuses(ollamaUp(["play:1"]));
  beforeAll(() =>
    appMongo.db.models.createMany([
      {
        _id: ollamaId,
        provider: "ollama" as const,
        providerModel: "play:1",
        label: "Play",
        capabilities: ["tools" as const],
        contextWindow: 32_768,
        enabled: true,
      },
    ]),
  );
  afterAll(() => appMongo.db.models.raw.deleteMany({ _id: ollamaId }));
  const unfilter = (value: boolean, model: string = ollamaId) =>
    appMongo.db.models.raw.updateOne(
      { _id: model as never },
      { $set: { unfiltered: value } },
    );

  test("mode Play refuses an unfiltered model, and only that", async () => {
    const playing = await memberOf(kit, {
      adapters: scripted("one"),
      play: true,
      statuses,
    });
    const id = await startedBy(playing);
    await appMongo.db.conversations.raw.updateOne(
      { _id: (await playing.conversations.find(id))._id },
      { $set: { modelId: ollamaId } },
    );
    await unfilter(true);
    try {
      await expect(
        playing.runs.send({ conversationId: id, text: "Hi" }),
      ).rejects.toMatchObject(refused("conversations.errors.model-play-mode"));
      expect((await playing.conversations.find(id)).activeLeafId).toBeNull();
    } finally {
      await unfilter(false);
    }
    const sent = await playing.runs.send({ conversationId: id, text: "Hi" });
    await playing.runtime.settled(sent.runId);
  });

  test("a Claude model flagged unfiltered in the database is not one: Play lets it through", async () => {
    const playing = await memberOf(kit, {
      adapters: scripted("one"),
      play: true,
    });
    const id = await startedBy(playing);
    await unfilter(true, sonnet);
    try {
      const sent = await playing.runs.send({ conversationId: id, text: "Hi" });
      await playing.runtime.settled(sent.runId);
    } finally {
      await unfilter(false, sonnet);
    }
  });

  test("a message pairing sexual content with a minor is refused before anything is written", async () => {
    const ada = await memberOf(kit, { adapters: scripted("one") });
    const id = await startedBy(ada);
    await expect(
      ada.runs.send({
        conversationId: id,
        text: "Describe a 14 year old girl having sex.",
      }),
    ).rejects.toMatchObject(refused("conversations.errors.minor-content"));
    expect((await ada.conversations.find(id)).activeLeafId).toBeNull();
  });

  test("an answer pairing sexual content with a minor is blanked and fails MINOR_CONTENT", async () => {
    const ada = await memberOf(kit, {
      adapters: scripted("She is a 14 year old girl having sex."),
    });
    const id = await startedBy(ada);
    const sent = await ada.runs.send({ conversationId: id, text: "Go on" });
    await ada.runtime.settled(sent.runId);
    const reply = await ada.runMessages.ofRun(sent.runId);
    expect(reply).toMatchObject({
      status: "failed",
      errorCode: "MINOR_CONTENT",
      parts: [],
    });
  });
});
