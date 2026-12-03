import { describe, expect, test } from "bun:test";
import {
  type GraphQLNamedType,
  getNamedType,
  isInterfaceType,
  isObjectType,
} from "graphql";
import { ObjectId } from "mongodb";
import { authApp } from "~/auth";
import { memberOf } from "~/conversations";
import { codeOf } from "~/fixtures";
import { graphql } from "~/generated/graphql";
import { makePersona } from "~/personas";
import { appMongo } from "../../config/db";
import { schema } from "../../http/schema";

const kit = authApp();

const CONVERSATION = graphql(`
  query LeakConversation($id: ID!) { conversation(id: $id) { id } }
`);
const CONVERSATIONS = graphql(`
  query LeakConversations { conversations { edges { node { id } } } }
`);
const PINNED = graphql(`
  query LeakPinned($id: ID!) { pinnedMessages(conversationId: $id) { id } }
`);
const ARTIFACTS = graphql(`
  query LeakArtifacts($id: ID!) { conversationArtifacts(conversationId: $id) { id } }
`);
const ATTACHMENT = graphql(`
  query LeakAttachment($id: ID!) { attachment(id: $id) { id } }
`);
const MEMORY = graphql(`
  query LeakMemory($id: ID!) { memoryItems(personaId: $id) { id } }
`);
const GENERATION = graphql(`
  query LeakGeneration($id: ID!) { generation(id: $id) { id } }
`);
const GENERATIONS = graphql(`
  query LeakGenerations { generations { totalCount edges { node { id } } } }
`);
const PROJECT = graphql(`
  query LeakProject($id: ID!) { project(id: $id) { id } }
`);
const PROJECTS = graphql(`
  query LeakProjects { projects { id } }
`);
const PENDING = graphql(`
  query LeakPending($id: ID!) { pendingActions(conversationId: $id) { id } }
`);

describe("no admin operation reaches a member's content", () => {
  test("the admin reads nothing of a member's conversations, messages, attachments, memory or projects", async () => {
    const ada = await memberOf(kit, { name: "Ada" });
    const admin = await memberOf(kit, { role: "admin" });
    const persona = await makePersona(ada.personas, {
      name: "Sage",
      defaultModelId: "claude-sonnet-5-5",
      tools: { memory: true },
    });
    const personaId = String(persona._id);
    const conversation = await ada.conversations.start({ personaId });
    const conversationId = String(conversation._id);
    await ada.memory.add(personaId, "ada's secret", "user");
    const project = await ada.projects.create({ name: "Secret" });
    const projectId = String(project._id);
    const attachment = await appMongo.as(ada.id).db.attachments.create({
      ownerId: ada.id,
      key: crypto.randomUUID(),
      kind: "text",
      mime: "text/plain",
      bytes: 1,
      name: "n",
      conversationId: conversation._id,
      messageId: new ObjectId(),
    });
    const client = kit.client(admin.token);
    const withId = (id: string) => ({ variables: { id } });
    expect(
      codeOf(await client.query(CONVERSATION, withId(conversationId))),
    ).toBe("conversations.errors.not-found");
    expect(codeOf(await client.query(PINNED, withId(conversationId)))).toBe(
      "conversations.errors.not-found",
    );
    expect(
      codeOf(await client.query(ARTIFACTS, withId(conversationId))),
    ).toBeDefined();
    expect(
      codeOf(await client.query(ATTACHMENT, withId(String(attachment._id)))),
    ).toBe("attachments.errors.not-found");
    expect(
      (await client.query(MEMORY, withId(personaId))).data?.memoryItems ?? [],
    ).toEqual([]);
    expect(codeOf(await client.query(PROJECT, withId(projectId)))).toBe(
      "projects.errors.not-found",
    );
    expect(
      (await client.query(CONVERSATIONS)).data?.conversations.edges,
    ).toEqual([]);
    expect((await client.query(PROJECTS)).data?.projects).toEqual([]);
    expect(codeOf(await client.query(PENDING, withId(conversationId)))).toBe(
      "conversations.errors.not-found",
    );
  });

  test("the admin reads nothing of a member's generations", async () => {
    const ada = await memberOf(kit, { name: "Ada" });
    const admin = await memberOf(kit, { role: "admin" });
    const generation = await appMongo.as(ada.id).db.generations.create({
      ownerId: ada.id,
      title: "Secret",
      request: "ada's secret request",
      modelId: "claude-sonnet-5-5",
      versions: [
        {
          text: "ada's secret text",
          translation: null,
          instruction: null,
          createdAt: new Date(),
          usage: {
            inputTokens: 0,
            outputTokens: 0,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
            webSearches: 0,
          },
        },
      ],
    });
    const client = kit.client(admin.token);
    expect(
      codeOf(
        await client.query(GENERATION, {
          variables: { id: String(generation._id) },
        }),
      ),
    ).toBe("generations.errors.not-found");
    const list = (await client.query(GENERATIONS)).data?.generations;
    expect(list?.totalCount).toBe(0);
    expect(list?.edges).toEqual([]);
  });

  test("no type an admin-only operation returns holds a member's content", () => {
    const content = new Set([
      "Conversation",
      "Message",
      "Attachment",
      "MemoryItem",
      "Project",
      "ProjectDocument",
      "Artifact",
      "ArtifactVersion",
      "ProposedAction",
      "Generation",
      "GenerationVersion",
      "GenerationTemplate",
    ]);
    const roots = [
      ["Query", ["adminSettings", "auditLog", "teamUsage", "budgetSettings"]],
      ["Query", ["members", "member", "invitations"]],
      ["Mutation", ["updateAdminSettings", "setDefaultBudget"]],
      ["Mutation", ["setMemberRole", "disableMember", "enableMember"]],
      ["Mutation", ["setMemberBudget", "inviteMember", "revokeInvitation"]],
    ] as const;
    const reached = new Set<string>();
    const walk = (type: GraphQLNamedType) => {
      if (reached.has(type.name)) return;
      reached.add(type.name);
      if (isObjectType(type) || isInterfaceType(type)) {
        for (const field of Object.values(type.getFields())) {
          walk(getNamedType(field.type));
        }
      }
    };
    for (const [root, names] of roots) {
      const fields = (
        root === "Query" ? schema.getQueryType() : schema.getMutationType()
      )?.getFields();
      for (const name of names) {
        const field = fields?.[name];
        expect(field).toBeDefined();
        if (field) walk(getNamedType(field.type));
      }
    }
    expect(reached.has("AuditEntry")).toBe(true);
    expect([...reached].filter((name) => content.has(name))).toEqual([]);
  });
});
