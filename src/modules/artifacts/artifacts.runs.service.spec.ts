import { beforeAll, describe, expect, test } from "bun:test";
import { fakeModel } from "@softistx/ai-testing";
import { ObjectId } from "mongodb";
import { adaptersByModel } from "~/ai";
import { authApp } from "~/auth";
import { memberOf, sonnet } from "~/conversations";
import { makePersona } from "~/personas";
import { appMongo } from "../../config/db";
import { MAX_ARTIFACTS, MAX_CONTENT, MAX_VERSIONS } from "./artifacts.rules";

const kit = authApp();
const refused = (code: string) => ({ extensions: { code } });
const usage = {
  inputTokens: 10,
  outputTokens: 5,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};

beforeAll(async () => {
  await appMongo.db.artifacts.raw.deleteMany({});
});

type Member = Awaited<ReturnType<typeof memberOf>>;

// A conversation of the member, on a persona with the artifact tools on or off.
async function conversationOf(ada: Member, artifacts = true) {
  const persona = await makePersona(ada.personas, {
    name: "Sage",
    defaultModelId: sonnet,
    tools: { artifacts },
  });
  const conversation = await ada.conversations.start({
    personaId: String(persona._id),
  });
  return { persona, conversation };
}

const runOf = (conversation: { _id: ObjectId }) => ({
  conversationId: conversation._id,
  messageId: new ObjectId(),
});

describe("ArtifactsRunsService writes", () => {
  test("create makes version 1, trimmed, owner-scoped", async () => {
    const ada = await memberOf(kit);
    const { conversation } = await conversationOf(ada);
    const run = runOf(conversation);
    const made = await ada.artifactRuns.create(run, {
      kind: "code",
      title: "  Sort  ",
      language: " ts ",
      content: "const a = 1;",
    });
    expect(made).toMatchObject({
      title: "Sort",
      language: "ts",
      latest: 1,
      kind: "code",
    });
    expect(made.versions).toHaveLength(1);
    expect(made.versions[0]).toMatchObject({
      number: 1,
      content: "const a = 1;",
    });
    expect(String(made.versions[0]?.messageId)).toBe(String(run.messageId));
    expect(String(made.ownerId)).toBe(String(conversation.ownerId));
  });

  test("a blank title or content, or a content past the limit, is refused", async () => {
    const ada = await memberOf(kit);
    const { conversation } = await conversationOf(ada);
    const run = runOf(conversation);
    for (const input of [
      { title: " ", content: "x" },
      { title: "T", content: " " },
      { title: "T", content: "x".repeat(MAX_CONTENT + 1) },
    ]) {
      await expect(
        ada.artifactRuns.create(run, { kind: "html", ...input }),
      ).rejects.toMatchObject(refused("validation.errors.invalid-input"));
    }
  });

  test("update appends a version and keeps the older ones", async () => {
    const ada = await memberOf(kit);
    const { conversation } = await conversationOf(ada);
    const run = runOf(conversation);
    const made = await ada.artifactRuns.create(run, {
      kind: "markdown",
      title: "Notes",
      content: "v1",
    });
    const next = runOf(conversation);
    const { artifact, version } = await ada.artifactRuns.update(
      next,
      String(made._id),
      "v2",
    );
    expect(version).toBe(2);
    expect(artifact.latest).toBe(2);
    expect(artifact.versions.map((v) => [v.number, v.content])).toEqual([
      [1, "v1"],
      [2, "v2"],
    ]);
    expect(String(artifact.versions[1]?.messageId)).toBe(
      String(next.messageId),
    );
  });

  test("two parallel updates take two distinct numbers", async () => {
    const ada = await memberOf(kit);
    const { conversation } = await conversationOf(ada);
    const run = runOf(conversation);
    const made = await ada.artifactRuns.create(run, {
      kind: "html",
      title: "P",
      content: "v1",
    });
    const results = await Promise.all([
      ada.artifactRuns.update(run, String(made._id), "a"),
      ada.artifactRuns.update(run, String(made._id), "b"),
    ]);
    expect(results.map((r) => r.version).sort()).toEqual([2, 3]);
    const stored = await ada.artifacts.find(String(made._id));
    expect(stored.versions.map((v) => v.number)).toEqual([1, 2, 3]);
  });

  test("update refuses an unknown id, a malformed one, another conversation's and a blank content", async () => {
    const ada = await memberOf(kit);
    const { conversation } = await conversationOf(ada);
    const other = await conversationOf(ada);
    const made = await ada.artifactRuns.create(runOf(conversation), {
      kind: "svg",
      title: "S",
      content: "<svg/>",
    });
    for (const id of [String(new ObjectId()), "nope"]) {
      await expect(
        ada.artifactRuns.update(runOf(conversation), id, "x"),
      ).rejects.toMatchObject(refused("artifacts.errors.not-found"));
    }
    await expect(
      ada.artifactRuns.update(runOf(other.conversation), String(made._id), "x"),
    ).rejects.toMatchObject(refused("artifacts.errors.not-found"));
    await expect(
      ada.artifactRuns.update(runOf(conversation), String(made._id), " "),
    ).rejects.toMatchObject(refused("validation.errors.invalid-input"));
  });

  test("another member cannot update an artifact", async () => {
    const ada = await memberOf(kit);
    const bob = await memberOf(kit, { name: "Bob" });
    const { conversation } = await conversationOf(ada);
    const made = await ada.artifactRuns.create(runOf(conversation), {
      kind: "html",
      title: "Mine",
      content: "x",
    });
    await expect(
      bob.artifactRuns.update(runOf(conversation), String(made._id), "y"),
    ).rejects.toMatchObject(refused("artifacts.errors.not-found"));
  });

  test("the versions are capped at 50", async () => {
    const ada = await memberOf(kit);
    const { conversation } = await conversationOf(ada);
    const run = runOf(conversation);
    const made = await ada.artifactRuns.create(run, {
      kind: "html",
      title: "Cap",
      content: "v1",
    });
    await appMongo.db.artifacts.raw.updateOne(
      { _id: made._id },
      { $set: { latest: MAX_VERSIONS } },
    );
    await expect(
      ada.artifactRuns.update(run, String(made._id), "more"),
    ).rejects.toMatchObject(refused("artifacts.errors.too-many-versions"));
  });

  test("a conversation holds at most 50 artifacts", async () => {
    const ada = await memberOf(kit);
    const { conversation } = await conversationOf(ada);
    const run = runOf(conversation);
    await appMongo.db.artifacts.raw.insertMany(
      Array.from({ length: MAX_ARTIFACTS }, () => ({
        _id: new ObjectId(),
        ownerId: conversation.ownerId,
        conversationId: conversation._id,
        messageId: run.messageId,
        kind: "html",
        title: "x",
        language: null,
        latest: 1,
        versions: [
          {
            number: 1,
            content: "x",
            messageId: run.messageId,
            createdAt: new Date(),
          },
        ],
        createdAt: new Date(),
        updatedAt: new Date(),
        createdBy: conversation.ownerId,
        updatedBy: conversation.ownerId,
        deletedBy: null,
      })) as never,
    );
    await expect(
      ada.artifactRuns.create(run, { kind: "html", title: "T", content: "x" }),
    ).rejects.toMatchObject(refused("artifacts.errors.too-many"));
  });
});

describe("ArtifactsRunsService kit", () => {
  const model = { capabilities: ["tools"] as readonly string[] };

  test("the tools are offered to an enabled persona, a tools model and the owner", async () => {
    const ada = await memberOf(kit);
    const { persona, conversation } = await conversationOf(ada);
    const base = { persona, conversation, messageId: new ObjectId(), model };
    expect(ada.artifactRuns.kit(base).tools.map((tool) => tool.name)).toEqual([
      "create_artifact",
      "update_artifact",
    ]);
    expect(
      ada.artifactRuns.kit({ ...base, model: { capabilities: [] } }).tools,
    ).toEqual([]);
    expect(
      ada.artifactRuns.kit({
        ...base,
        persona: { tools: { ...persona.tools, artifacts: false } },
      }).tools,
    ).toEqual([]);
    const bob = await memberOf(kit, { name: "Bob" });
    expect(bob.artifactRuns.kit(base).tools).toEqual([]);
  });
});

describe("artifacts in a run", () => {
  test("the model makes then updates an artifact; the message shows it and reads show both versions", async () => {
    const model = fakeModel([
      {
        toolCalls: [
          {
            name: "create_artifact",
            input: { kind: "html", title: "Page", content: "<p>v1</p>" },
          },
        ],
        usage,
      },
      { text: "Done", usage },
    ]);
    const ada = await memberOf(kit, {
      adapters: adaptersByModel({
        [sonnet]: model,
        "claude-haiku-5-5": fakeModel([{ object: { title: "T" }, usage }]),
      }),
    });
    const { conversation } = await conversationOf(ada);
    const sent = await ada.runs.send({
      conversationId: String(conversation._id),
      text: "Make a page",
    });
    await ada.runtime.settled(sent.runId);
    await kit.auth.background.settled();
    const list = await ada.artifacts.ofConversation(String(conversation._id));
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ title: "Page", latest: 1, kind: "html" });
    expect(String(list[0]?.messageId)).toBe(sent.runId);
  });

  test("a persona without the tools never sees them", async () => {
    const model = fakeModel([{ text: "No tools", usage }]);
    const ada = await memberOf(kit, {
      adapters: adaptersByModel({
        [sonnet]: model,
        "claude-haiku-5-5": fakeModel([{ object: { title: "T" }, usage }]),
      }),
    });
    const { conversation } = await conversationOf(ada, false);
    const sent = await ada.runs.send({
      conversationId: String(conversation._id),
      text: "Hi",
    });
    await ada.runtime.settled(sent.runId);
    await kit.auth.background.settled();
    expect(
      await ada.artifacts.ofConversation(String(conversation._id)),
    ).toEqual([]);
  });
});
