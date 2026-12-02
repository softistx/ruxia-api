import { describe, expect, test } from "bun:test";
import { ObjectId } from "mongodb";
import { authApp } from "~/auth";
import { memberOf, sonnet } from "~/conversations";
import { codeOf } from "~/fixtures";
import { graphql } from "~/generated/graphql";
import { makePersona } from "~/personas";

const kit = authApp();

const ARTIFACT_QUERY = graphql(`
  query Artifact($id: ID!) {
    artifact(id: $id) {
      id conversationId messageId kind title language latestVersion
      versions { number content messageId createdAt }
      createdAt updatedAt
    }
  }
`);
const CONVERSATION_ARTIFACTS_QUERY = graphql(`
  query ConversationArtifacts($conversationId: ID!) {
    conversationArtifacts(conversationId: $conversationId) { id title latestVersion }
  }
`);

async function madeBy(ada: Awaited<ReturnType<typeof memberOf>>) {
  const persona = await makePersona(ada.personas, {
    name: "Sage",
    defaultModelId: sonnet,
    tools: { artifacts: true },
  });
  const conversation = await ada.conversations.start({
    personaId: String(persona._id),
  });
  const run = { conversationId: conversation._id, messageId: new ObjectId() };
  const artifact = await ada.artifactRuns.create(run, {
    kind: "code",
    title: "Sort",
    language: "ts",
    content: "const a = 1;",
  });
  await ada.artifactRuns.update(run, String(artifact._id), "const a = 2;");
  return { conversation, artifact };
}

describe("artifacts over /graphql", () => {
  test("a member reads an artifact with its versions and the conversation's list", async () => {
    const ada = await memberOf(kit);
    const { conversation, artifact } = await madeBy(ada);
    const client = kit.client(ada.token);
    const one = await client.query(ARTIFACT_QUERY, {
      variables: { id: String(artifact._id) },
    });
    expect(one.data?.artifact).toMatchObject({
      id: String(artifact._id),
      kind: "CODE",
      title: "Sort",
      language: "ts",
      latestVersion: 2,
    });
    expect(
      one.data?.artifact.versions.map((v) => [v.number, v.content]),
    ).toEqual([
      [1, "const a = 1;"],
      [2, "const a = 2;"],
    ]);
    const list = await client.query(CONVERSATION_ARTIFACTS_QUERY, {
      variables: { conversationId: String(conversation._id) },
    });
    expect(list.data?.conversationArtifacts).toEqual([
      { id: String(artifact._id), title: "Sort", latestVersion: 2 },
    ]);
  });

  test("another member and the admin get not-found; an anonymous caller is not signed in", async () => {
    const ada = await memberOf(kit);
    const bea = await memberOf(kit);
    const admin = await memberOf(kit, { role: "admin" });
    const { conversation, artifact } = await madeBy(ada);
    for (const other of [bea, admin]) {
      const client = kit.client(other.token);
      expect(
        codeOf(
          await client.query(ARTIFACT_QUERY, {
            variables: { id: String(artifact._id) },
          }),
        ),
      ).toBe("artifacts.errors.not-found");
      expect(
        codeOf(
          await client.query(CONVERSATION_ARTIFACTS_QUERY, {
            variables: { conversationId: String(conversation._id) },
          }),
        ),
      ).toBe("conversations.errors.not-found");
    }
    expect(
      codeOf(
        await kit.client().query(ARTIFACT_QUERY, {
          variables: { id: String(artifact._id) },
        }),
      ),
    ).toBe("auth.errors.unauthenticated");
  });
});
