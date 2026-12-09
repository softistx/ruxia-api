import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { authApp, signedInAccount } from "~/auth";
import { codeOf } from "~/fixtures";
import { graphql } from "~/generated/graphql";
import { appMongo } from "../../config/db";

const CREATE_APP = graphql(`
  mutation IntegrationMessagesApp($name: String!, $scopes: [IntegrationScope!]!) {
    createIntegrationApp(name: $name, scopes: $scopes) { id messageRetentionDays }
  }
`);

const CREATE_KEY = graphql(`
  mutation IntegrationMessagesKey($appId: ID!) {
    createIntegrationKey(appId: $appId) { key }
  }
`);

const SET_RETENTION = graphql(`
  mutation IntegrationMessagesRetention($id: ID!, $days: Int) {
    setIntegrationAppMessageRetention(id: $id, days: $days) { id messageRetentionDays }
  }
`);

const CREATE = graphql(`
  mutation IntegrationConversationCreate($input: CreateIntegrationConversationInput!) {
    createIntegrationConversation(input: $input) {
      id namespace ref state lastMessageAt closedAt
      participants { iss sub displayName role unreadCount lastReadAt }
    }
  }
`);

const ADD = graphql(`
  mutation IntegrationParticipantsAdd($conversationId: ID!, $participants: [IntegrationConversationParticipantInput!]!) {
    addIntegrationParticipants(conversationId: $conversationId, participants: $participants) {
      participants { sub }
    }
  }
`);

const REMOVE = graphql(`
  mutation IntegrationParticipantRemove($conversationId: ID!, $participant: IntegrationParticipantRefInput!) {
    removeIntegrationParticipant(conversationId: $conversationId, participant: $participant) {
      participants { sub }
    }
  }
`);

const POST = graphql(`
  mutation IntegrationMessagePost($input: PostIntegrationMessageInput!) {
    postIntegrationMessage(input: $input) {
      id conversationId text clientId createdAt
      sender { iss sub displayName }
    }
  }
`);

const READ = graphql(`
  mutation IntegrationMessagesRead($conversationId: ID!, $participant: IntegrationParticipantRefInput!, $upTo: ID!) {
    markIntegrationRead(conversationId: $conversationId, participant: $participant, upTo: $upTo) {
      participants { sub unreadCount lastReadAt }
    }
  }
`);

const CLOSE = graphql(`
  mutation IntegrationConversationClose($conversationId: ID!) {
    closeIntegrationConversation(conversationId: $conversationId) { id state closedAt }
  }
`);

const DELETE = graphql(`
  mutation IntegrationConversationDelete($conversationId: ID!) {
    deleteIntegrationConversation(conversationId: $conversationId)
  }
`);

const ONE = graphql(`
  query IntegrationConversationRead($id: ID!) {
    integrationConversation(id: $id) { id state participants { sub unreadCount } }
  }
`);

const LIST = graphql(`
  query IntegrationConversationsList($namespace: String!, $ref: String, $participant: IntegrationParticipantRefInput, $first: Int) {
    integrationConversations(namespace: $namespace, ref: $ref, participant: $participant, first: $first) {
      totalCount
      edges { node { id ref } }
      pageInfo { hasNextPage endCursor }
    }
  }
`);

const THREAD = graphql(`
  query IntegrationMessagesThread($conversationId: ID!, $first: Int, $after: String) {
    integrationMessages(conversationId: $conversationId, first: $first, after: $after) {
      totalCount
      edges { node { id text sender { sub } } }
      pageInfo { hasNextPage endCursor }
    }
  }
`);

const clean = async () => {
  await appMongo.db.integrationConversations.raw.deleteMany({});
  await appMongo.db.integrationMessages.raw.deleteMany({});
  await appMongo.db.integrationKeys.raw.deleteMany({});
  await appMongo.db.integrationApps.raw.deleteMany({});
  await appMongo.db.auditLog.raw.deleteMany({});
};
beforeEach(clean);
afterAll(clean);

const ISS = "https://id.example";
const person = (sub: string, role = "staff") => ({
  iss: ISS,
  sub,
  displayName: `Person ${sub}`,
  role,
});
const who = (sub: string) => ({ iss: ISS, sub });
const conversation = (ref = "appointment-1") => ({
  namespace: "clinic",
  ref,
  participants: [person("doc"), person("pat", "patient")],
});

async function issue(
  kit: ReturnType<typeof authApp>,
  name: string,
  scopes: ("calls" | "messages")[] = ["messages"],
) {
  const zoe = kit.client((await signedInAccount(kit, { role: "admin" })).token);
  const app = (await zoe.query(CREATE_APP, { variables: { name, scopes } }))
    .data?.createIntegrationApp;
  const key = (
    await zoe.query(CREATE_KEY, { variables: { appId: app?.id as string } })
  ).data?.createIntegrationKey.key;
  return { zoe, appId: app?.id as string, key: key as string };
}

describe("integration conversations over /graphql", () => {
  test("two people talk, read, and the conversation closes", async () => {
    const kit = authApp();
    const { key } = await issue(kit, "consumer-a");
    const service = kit.client(key);

    const made = (
      await service.query(CREATE, { variables: { input: conversation() } })
    ).data?.createIntegrationConversation;
    expect(made).toMatchObject({
      state: "OPEN",
      ref: "appointment-1",
      lastMessageAt: null,
    });
    const conversationId = made?.id as string;
    expect(
      (await service.query(CREATE, { variables: { input: conversation() } }))
        .data?.createIntegrationConversation.id,
    ).toBe(conversationId);

    const post = (sub: string, text: string, clientId: string) =>
      service.query(POST, {
        variables: {
          input: { conversationId, sender: who(sub), text, clientId },
        },
      });
    const first = (await post("pat", "Hello", "c1")).data
      ?.postIntegrationMessage;
    expect(first).toMatchObject({
      text: "Hello",
      clientId: "c1",
      sender: { sub: "pat", displayName: "Person pat" },
    });
    expect(
      (await post("pat", "Hello", "c1")).data?.postIntegrationMessage.id,
    ).toBe(first?.id as string);
    await post("doc", "Hi", "c2");

    const thread = await service.query(THREAD, {
      variables: { conversationId, first: 1 },
    });
    expect(thread.data?.integrationMessages).toMatchObject({
      totalCount: 2,
      pageInfo: { hasNextPage: true },
    });
    expect(
      thread.data?.integrationMessages.edges.map((e) => e.node.text),
    ).toEqual(["Hello"]);
    const next = await service.query(THREAD, {
      variables: {
        conversationId,
        after: thread.data?.integrationMessages.pageInfo.endCursor,
      },
    });
    expect(
      next.data?.integrationMessages.edges.map((e) => e.node.text),
    ).toEqual(["Hi"]);

    const unread = (
      await service.query(ONE, { variables: { id: conversationId } })
    ).data?.integrationConversation.participants;
    expect(unread?.map((p) => [p.sub, p.unreadCount])).toEqual([
      ["doc", 1],
      ["pat", 1],
    ]);
    const read = await service.query(READ, {
      variables: {
        conversationId,
        participant: who("doc"),
        upTo: first?.id as string,
      },
    });
    expect(
      read.data?.markIntegrationRead.participants.find((p) => p.sub === "doc"),
    ).toMatchObject({ unreadCount: 0 });

    const closed = (
      await service.query(CLOSE, { variables: { conversationId } })
    ).data?.closeIntegrationConversation;
    expect(closed).toMatchObject({ state: "CLOSED" });
    expect(codeOf(await post("pat", "Late", "c3"))).toBe(
      "integration.errors.conversation-closed",
    );
  });

  test("participants change, and the conversation is deleted", async () => {
    const kit = authApp();
    const { key } = await issue(kit, "consumer-a");
    const service = kit.client(key);
    const conversationId = (
      await service.query(CREATE, { variables: { input: conversation() } })
    ).data?.createIntegrationConversation.id as string;
    const added = await service.query(ADD, {
      variables: { conversationId, participants: [person("nurse")] },
    });
    expect(
      added.data?.addIntegrationParticipants.participants.map((p) => p.sub),
    ).toEqual(["doc", "pat", "nurse"]);
    const removed = await service.query(REMOVE, {
      variables: { conversationId, participant: who("doc") },
    });
    expect(
      removed.data?.removeIntegrationParticipant.participants.map((p) => p.sub),
    ).toEqual(["pat", "nurse"]);
    expect(
      codeOf(
        await service.query(POST, {
          variables: {
            input: {
              conversationId,
              sender: who("doc"),
              text: "Hi",
              clientId: "x",
            },
          },
        }),
      ),
    ).toBe("integration.errors.not-conversation-participant");
    expect(
      (await service.query(DELETE, { variables: { conversationId } })).data
        ?.deleteIntegrationConversation,
    ).toBe(conversationId);
    expect(
      codeOf(await service.query(ONE, { variables: { id: conversationId } })),
    ).toBe("integration.errors.conversation-not-found");
  });

  test("conversations are listed by namespace, ref and participant, and never cross apps", async () => {
    const kit = authApp();
    const a = await issue(kit, "consumer-a");
    const b = await issue(kit, "consumer-b");
    const svcA = kit.client(a.key);
    const svcB = kit.client(b.key);
    const first = (
      await svcA.query(CREATE, { variables: { input: conversation("r1") } })
    ).data?.createIntegrationConversation.id as string;
    await svcA.query(CREATE, {
      variables: {
        input: {
          ...conversation("r2"),
          participants: [person("x"), person("y")],
        },
      },
    });
    await svcB.query(CREATE, { variables: { input: conversation("r1") } });

    const list = await svcA.query(LIST, {
      variables: { namespace: "clinic", first: 1 },
    });
    expect(list.data?.integrationConversations.totalCount).toBe(2);
    expect(list.data?.integrationConversations.pageInfo.hasNextPage).toBe(true);
    const byRef = await svcA.query(LIST, {
      variables: { namespace: "clinic", ref: "r1" },
    });
    expect(
      byRef.data?.integrationConversations.edges.map((e) => e.node.id),
    ).toEqual([first]);
    const byPerson = await svcA.query(LIST, {
      variables: { namespace: "clinic", participant: who("x") },
    });
    expect(byPerson.data?.integrationConversations.totalCount).toBe(1);
    expect(codeOf(await svcB.query(ONE, { variables: { id: first } }))).toBe(
      "integration.errors.conversation-not-found",
    );
    expect(
      codeOf(
        await svcB.query(DELETE, { variables: { conversationId: first } }),
      ),
    ).toBe("integration.errors.conversation-not-found");
    expect(
      codeOf(await svcA.query(LIST, { variables: { namespace: "bad space" } })),
    ).toBe("integration.errors.invalid-namespace");
  });

  test("guards: the messages scope, no member, no anonymous; a bad text", async () => {
    const kit = authApp();
    const calls = await issue(kit, "calls-only", ["calls"]);
    expect(
      codeOf(
        await kit
          .client(calls.key)
          .query(CREATE, { variables: { input: conversation() } }),
      ),
    ).toBe("integration.errors.scope-denied");
    const ada = kit.client((await signedInAccount(kit)).token);
    expect(
      codeOf(await ada.query(CREATE, { variables: { input: conversation() } })),
    ).toBe("auth.errors.forbidden");
    expect(
      codeOf(
        await kit
          .client()
          .query(CREATE, { variables: { input: conversation() } }),
      ),
    ).toBe("auth.errors.unauthenticated");
    const full = await issue(kit, "consumer-c");
    const service = kit.client(full.key);
    const conversationId = (
      await service.query(CREATE, { variables: { input: conversation() } })
    ).data?.createIntegrationConversation.id as string;
    const post = (text: string) =>
      service.query(POST, {
        variables: {
          input: { conversationId, sender: who("pat"), text, clientId: "c" },
        },
      });
    expect(codeOf(await post("   "))).toBe(
      "integration.errors.invalid-message",
    );
    expect(codeOf(await post("x".repeat(4001)))).toBe(
      "validation.errors.invalid-input",
    );
  });

  test("an administrator sets the retention of an app", async () => {
    const kit = authApp();
    const { zoe, appId } = await issue(kit, "consumer-a");
    const set = (days: number | null) =>
      zoe.query(SET_RETENTION, { variables: { id: appId, days } });
    expect((await set(30)).data?.setIntegrationAppMessageRetention).toEqual({
      id: appId,
      messageRetentionDays: 30,
    });
    expect(
      (await set(null)).data?.setIntegrationAppMessageRetention
        .messageRetentionDays,
    ).toBeNull();
    expect(codeOf(await set(0))).toBe("validation.errors.invalid-input");
    const member = kit.client((await signedInAccount(kit)).token);
    expect(
      codeOf(
        await member.query(SET_RETENTION, {
          variables: { id: appId, days: 5 },
        }),
      ),
    ).toBe("auth.errors.forbidden");
  });
});
