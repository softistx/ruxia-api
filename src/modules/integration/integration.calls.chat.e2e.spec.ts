import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { authApp, signedInAccount } from "~/auth";
import { codeOf } from "~/fixtures";
import { graphql } from "~/generated/graphql";
import { appMongo } from "../../config/db";
import { noWavix } from "../voice/voice.wavix";

const CREATE_APP = graphql(`
  mutation IntegrationChatApp($name: String!, $scopes: [IntegrationScope!]!) {
    createIntegrationApp(name: $name, scopes: $scopes) { id }
  }
`);

const CREATE_KEY = graphql(`
  mutation IntegrationChatKey($appId: ID!) {
    createIntegrationKey(appId: $appId) { key }
  }
`);

const CREATE_CALL = graphql(`
  mutation IntegrationChatCreate($input: CreateIntegrationCallInput!) {
    createIntegrationCall(input: $input) { id chat }
  }
`);

const SEND = graphql(`
  mutation IntegrationChatSend($callId: ID!, $from: IntegrationCallPersonInput!, $text: String!) {
    sendIntegrationCallMessage(callId: $callId, from: $from, text: $text) {
      id text at from { iss sub displayName }
    }
  }
`);

const MESSAGES = graphql(`
  query IntegrationChatMessages($callId: ID!, $first: Int, $after: String) {
    integrationCallMessages(callId: $callId, first: $first, after: $after) {
      totalCount
      pageInfo { hasNextPage endCursor }
      edges { node { id text from { sub } } }
    }
  }
`);

const DELETE = graphql(`
  mutation IntegrationChatDelete($callId: ID!, $by: IntegrationCallPersonInput!, $messageId: ID!) {
    deleteIntegrationCallMessage(callId: $callId, by: $by, messageId: $messageId)
  }
`);

const END = graphql(`
  mutation IntegrationChatEnd($callId: ID!) {
    endIntegrationCall(callId: $callId) { id state }
  }
`);

const clean = async () => {
  await appMongo.db.integrationCalls.raw.deleteMany({});
  await appMongo.db.integrationCallMessages.raw.deleteMany({});
  await appMongo.db.integrationKeys.raw.deleteMany({});
  await appMongo.db.integrationApps.raw.deleteMany({});
  await appMongo.db.auditLog.raw.deleteMany({});
};
beforeEach(clean);
afterAll(clean);

const ISS = "https://id.example";
const person = (sub: string, role: "HOST" | "GUEST") => ({
  iss: ISS,
  sub,
  displayName: `Person ${sub}`,
  role,
});
const who = (sub: string) => ({ iss: ISS, sub });

async function issue(
  kit: ReturnType<typeof authApp>,
  name: string,
  scopes: ("calls" | "messages")[] = ["calls"],
) {
  const zoe = kit.client((await signedInAccount(kit, { role: "admin" })).token);
  const app = (await zoe.query(CREATE_APP, { variables: { name, scopes } }))
    .data?.createIntegrationApp;
  return (
    await zoe.query(CREATE_KEY, { variables: { appId: app?.id as string } })
  ).data?.createIntegrationKey.key as string;
}

describe("a call's chat over /graphql", () => {
  test("send, page, delete, then the end closes the chat", async () => {
    const kit = authApp(undefined, { wavix: noWavix });
    const service = kit.client(await issue(kit, "chat-a"));
    const made = (
      await service.query(CREATE_CALL, {
        variables: {
          input: {
            namespace: "school",
            ref: "lesson",
            kind: "VIDEO" as const,
            mode: "CLASS" as const,
            chat: true,
            participants: [person("teacher", "HOST"), person("kid", "GUEST")],
          },
        },
      })
    ).data?.createIntegrationCall;
    expect(made?.chat).toBe(true);
    const callId = made?.id as string;

    const sent = await service.query(SEND, {
      variables: { callId, from: who("kid"), text: " hi " },
    });
    expect(sent.data?.sendIntegrationCallMessage).toMatchObject({
      text: "hi",
      from: { sub: "kid", displayName: "Person kid" },
    });
    await service.query(SEND, {
      variables: { callId, from: who("teacher"), text: "welcome" },
    });
    const first = (
      await service.query(MESSAGES, { variables: { callId, first: 1 } })
    ).data?.integrationCallMessages;
    expect(first?.totalCount).toBe(2);
    expect(first?.edges.map((e) => e.node.text)).toEqual(["hi"]);
    expect(first?.pageInfo.hasNextPage).toBe(true);

    expect(
      codeOf(
        await service.query(SEND, {
          variables: { callId, from: who("stranger"), text: "x" },
        }),
      ),
    ).toBe("integration.errors.not-participant");
    expect(
      codeOf(
        await service.query(DELETE, {
          variables: {
            callId,
            by: who("kid"),
            messageId: sent.data?.sendIntegrationCallMessage.id as string,
          },
        }),
      ),
    ).toBe("integration.errors.not-host");
    const deleted = await service.query(DELETE, {
      variables: {
        callId,
        by: who("teacher"),
        messageId: sent.data?.sendIntegrationCallMessage.id as string,
      },
    });
    expect(deleted.data?.deleteIntegrationCallMessage).toBe(true);

    await service.query(END, { variables: { callId } });
    expect(
      codeOf(
        await service.query(SEND, {
          variables: { callId, from: who("kid"), text: "late" },
        }),
      ),
    ).toBe("integration.errors.call-ended");
    const after = await service.query(MESSAGES, { variables: { callId } });
    expect(after.data?.integrationCallMessages.totalCount).toBe(1);
  });

  test("a call made without chat has none, and the scope is required", async () => {
    const kit = authApp(undefined, { wavix: noWavix });
    const service = kit.client(await issue(kit, "chat-b"));
    const made = (
      await service.query(CREATE_CALL, {
        variables: {
          input: {
            namespace: "school",
            ref: "plain",
            kind: "AUDIO" as const,
            participants: [person("a", "HOST"), person("b", "GUEST")],
          },
        },
      })
    ).data?.createIntegrationCall;
    expect(made?.chat).toBe(false);
    const callId = made?.id as string;
    expect(
      codeOf(
        await service.query(SEND, {
          variables: { callId, from: who("a"), text: "x" },
        }),
      ),
    ).toBe("integration.errors.chat-disabled");
    const messagesOnly = kit.client(await issue(kit, "chat-c", ["messages"]));
    expect(
      codeOf(await messagesOnly.query(MESSAGES, { variables: { callId } })),
    ).toBe("integration.errors.scope-denied");
  });
});
