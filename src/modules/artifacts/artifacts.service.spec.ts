import { beforeAll, describe, expect, test } from "bun:test";
import { ObjectId } from "mongodb";
import { authApp } from "~/auth";
import { memberOf, sonnet } from "~/conversations";
import { makePersona } from "~/personas";
import { appMongo } from "../../config/db";

const kit = authApp();
const refused = (code: string) => ({ extensions: { code } });

beforeAll(async () => {
  await appMongo.db.artifacts.raw.deleteMany({});
});

type Member = Awaited<ReturnType<typeof memberOf>>;

async function withArtifact(ada: Member, title = "Page") {
  const persona = await makePersona(ada.personas, {
    name: "Sage",
    defaultModelId: sonnet,
    tools: { artifacts: true },
  });
  const conversation = await ada.conversations.start({
    personaId: String(persona._id),
  });
  const artifact = await ada.artifactRuns.create(
    { conversationId: conversation._id, messageId: new ObjectId() },
    { kind: "html", title, content: "<p>hi</p>" },
  );
  return { conversation, artifact };
}

describe("ArtifactsService", () => {
  test("find returns the artifact with its versions and ofConversation lists oldest first", async () => {
    const ada = await memberOf(kit);
    const { conversation, artifact } = await withArtifact(ada, "One");
    await ada.artifactRuns.create(
      { conversationId: conversation._id, messageId: new ObjectId() },
      { kind: "svg", title: "Two", content: "<svg/>" },
    );
    const found = await ada.artifacts.find(String(artifact._id));
    expect(found.title).toBe("One");
    expect(found.versions).toHaveLength(1);
    const list = await ada.artifacts.ofConversation(String(conversation._id));
    expect(list.map((a) => a.title)).toEqual(["One", "Two"]);
  });

  test("another member and the admin get not-found, never the content", async () => {
    const ada = await memberOf(kit);
    const bob = await memberOf(kit, { name: "Bob" });
    const root = await memberOf(kit, { role: "admin", name: "Root" });
    const { conversation, artifact } = await withArtifact(ada);
    for (const other of [bob, root]) {
      await expect(
        other.artifacts.find(String(artifact._id)),
      ).rejects.toMatchObject(refused("artifacts.errors.not-found"));
      await expect(
        other.artifacts.ofConversation(String(conversation._id)),
      ).rejects.toMatchObject(refused("conversations.errors.not-found"));
    }
  });

  test("an unknown or malformed id is not-found", async () => {
    const ada = await memberOf(kit);
    for (const id of [String(new ObjectId()), "nope"]) {
      await expect(ada.artifacts.find(id)).rejects.toMatchObject(
        refused("artifacts.errors.not-found"),
      );
    }
  });

  test("an artifact of a deleted conversation is not-found", async () => {
    const ada = await memberOf(kit);
    const { conversation, artifact } = await withArtifact(ada);
    await ada.conversations.delete(String(conversation._id));
    await expect(
      ada.artifacts.find(String(artifact._id)),
    ).rejects.toMatchObject(refused("artifacts.errors.not-found"));
  });
});
