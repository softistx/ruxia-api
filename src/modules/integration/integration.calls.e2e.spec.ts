import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { authApp, signedInAccount } from "~/auth";
import { codeOf } from "~/fixtures";
import { graphql } from "~/generated/graphql";
import { appMongo } from "../../config/db";
import { noWavix, type WavixPorts } from "../voice/voice.wavix";

const CREATE_APP = graphql(`
  mutation IntegrationCallsApp($name: String!, $scopes: [IntegrationScope!]!) {
    createIntegrationApp(name: $name, scopes: $scopes) { id }
  }
`);

const CREATE_KEY = graphql(`
  mutation IntegrationCallsKey($appId: ID!) {
    createIntegrationKey(appId: $appId) { key }
  }
`);

const CREATE_CALL = graphql(`
  mutation IntegrationCallCreate($input: CreateIntegrationCallInput!) {
    createIntegrationCall(input: $input) {
      id namespace ref kind state endReason durationSeconds firstJoinAt endedAt
      participants { iss sub displayName role firstJoinAt lastJoinAt }
    }
  }
`);

const JOIN_CALL = graphql(`
  mutation IntegrationCallJoin($input: JoinIntegrationCallInput!) {
    joinIntegrationCall(input: $input) {
      url room user peerUsers expiresAt
      token { webtransport websocket }
    }
  }
`);

const END_CALL = graphql(`
  mutation IntegrationCallEnd($callId: ID!) {
    endIntegrationCall(callId: $callId) { id state endReason endedAt durationSeconds }
  }
`);

const READ_CALL = graphql(`
  query IntegrationCallRead($id: ID!) {
    integrationCall(id: $id) { id state ref participants { sub lastJoinAt } }
  }
`);

const LIST_CALLS = graphql(`
  query IntegrationCallsList($namespace: String!, $ref: String, $first: Int) {
    integrationCalls(namespace: $namespace, ref: $ref, first: $first) {
      totalCount
      edges { node { id ref } }
      pageInfo { hasNextPage endCursor }
    }
  }
`);

const clean = async () => {
  await appMongo.db.integrationCalls.raw.deleteMany({});
  await appMongo.db.integrationKeys.raw.deleteMany({});
  await appMongo.db.integrationApps.raw.deleteMany({});
  await appMongo.db.auditLog.raw.deleteMany({});
};
beforeEach(clean);
afterAll(clean);

const minted: Record<string, unknown>[] = [];
const wavix: WavixPorts = {
  ...noWavix,
  minter: {
    mint: async () => "agent",
    mintForTransports: async (input) => {
      minted.push(input as unknown as Record<string, unknown>);
      return { webtransport: `wt-${input.sub}`, websocket: `ws-${input.sub}` };
    },
  },
  relayUrl: (room) => `https://relay.test/wavix/ruxia/${room}`,
};

const ISS = "https://id.example";
const person = (sub: string, role: "HOST" | "GUEST") => ({
  iss: ISS,
  sub,
  displayName: `Person ${sub}`,
  role,
});
const call = (ref = "appointment-1") => ({
  namespace: "clinic",
  ref,
  kind: "VIDEO" as const,
  participants: [person("doc", "HOST"), person("pat", "GUEST")],
});

async function issue(
  kit: ReturnType<typeof authApp>,
  name: string,
  scopes: ("calls" | "messages")[] = ["calls"],
) {
  const zoe = kit.client((await signedInAccount(kit, { role: "admin" })).token);
  const app = (await zoe.query(CREATE_APP, { variables: { name, scopes } }))
    .data?.createIntegrationApp;
  const key = (
    await zoe.query(CREATE_KEY, { variables: { appId: app?.id as string } })
  ).data?.createIntegrationKey.key;
  return { zoe, appId: app?.id as string, key: key as string };
}

describe("integration calls over /graphql", () => {
  test("two participants go live in a room of their own, and the call ends", async () => {
    minted.length = 0;
    const kit = authApp(undefined, { wavix });
    const { key, appId } = await issue(kit, "consumer-a");
    const service = kit.client(key);

    const made = (
      await service.query(CREATE_CALL, { variables: { input: call() } })
    ).data?.createIntegrationCall;
    expect(made).toMatchObject({
      state: "OPEN",
      ref: "appointment-1",
      kind: "VIDEO",
      endReason: null,
      durationSeconds: null,
    });
    const callId = made?.id as string;
    const again = await service.query(CREATE_CALL, {
      variables: { input: call() },
    });
    expect(again.data?.createIntegrationCall.id).toBe(callId);

    const join = async (sub: string) =>
      (
        await service.query(JOIN_CALL, {
          variables: { input: { callId, iss: ISS, sub } },
        })
      ).data?.joinIntegrationCall;
    const doc = await join("doc");
    const pat = await join("pat");
    expect(doc?.room).toBe(`i-${appId}-${callId}`);
    expect(pat?.room).toBe(doc?.room);
    expect(doc?.url).toBe(`https://relay.test/wavix/ruxia/${doc?.room}`);
    expect(doc?.user).not.toBe(pat?.user);
    expect(doc?.peerUsers).toEqual([pat?.user as string]);
    expect(pat?.peerUsers).toEqual([doc?.user as string]);
    expect(doc?.token).toEqual({
      webtransport: `wt-${doc?.user}`,
      websocket: `ws-${doc?.user}`,
    });
    expect(minted).toHaveLength(2);
    expect(minted[1]).toMatchObject({
      sub: pat?.user,
      pubs: [pat?.user],
      subs: [doc?.user],
    });

    const read = (await service.query(READ_CALL, { variables: { id: callId } }))
      .data?.integrationCall;
    expect(read?.participants.every((p) => p.lastJoinAt !== null)).toBe(true);

    const ended = (await service.query(END_CALL, { variables: { callId } }))
      .data?.endIntegrationCall;
    expect(ended).toMatchObject({ state: "ENDED", endReason: "REQUESTED" });
    expect(ended?.durationSeconds).toBeGreaterThanOrEqual(0);
    expect(
      codeOf(
        await service.query(JOIN_CALL, {
          variables: { input: { callId, iss: ISS, sub: "doc" } },
        }),
      ),
    ).toBe("integration.errors.call-ended");
  });

  test("only a listed participant joins, and no relay is unavailable", async () => {
    const kit = authApp(undefined, { wavix });
    const { key } = await issue(kit, "consumer-a");
    const service = kit.client(key);
    const callId = (
      await service.query(CREATE_CALL, { variables: { input: call() } })
    ).data?.createIntegrationCall.id as string;
    expect(
      codeOf(
        await service.query(JOIN_CALL, {
          variables: { input: { callId, iss: ISS, sub: "stranger" } },
        }),
      ),
    ).toBe("integration.errors.not-participant");

    const bare = authApp();
    const other = await issue(bare, "consumer-b");
    const bareService = bare.client(other.key);
    const bareId = (
      await bareService.query(CREATE_CALL, { variables: { input: call() } })
    ).data?.createIntegrationCall.id as string;
    expect(
      codeOf(
        await bareService.query(JOIN_CALL, {
          variables: { input: { callId: bareId, iss: ISS, sub: "doc" } },
        }),
      ),
    ).toBe("integration.errors.calls-unavailable");
  });

  test("calls are listed by namespace and ref, and never cross apps", async () => {
    const kit = authApp(undefined, { wavix });
    const a = await issue(kit, "consumer-a");
    const b = await issue(kit, "consumer-b");
    const svcA = kit.client(a.key);
    const svcB = kit.client(b.key);
    const first = (
      await svcA.query(CREATE_CALL, { variables: { input: call("r1") } })
    ).data?.createIntegrationCall.id as string;
    await svcA.query(CREATE_CALL, { variables: { input: call("r2") } });
    await svcB.query(CREATE_CALL, { variables: { input: call("r1") } });

    const list = await svcA.query(LIST_CALLS, {
      variables: { namespace: "clinic", first: 1 },
    });
    expect(list.data?.integrationCalls.totalCount).toBe(2);
    expect(list.data?.integrationCalls.pageInfo.hasNextPage).toBe(true);
    const byRef = await svcA.query(LIST_CALLS, {
      variables: { namespace: "clinic", ref: "r1" },
    });
    expect(byRef.data?.integrationCalls.edges.map((e) => e.node.id)).toEqual([
      first,
    ]);
    expect(
      codeOf(await svcB.query(READ_CALL, { variables: { id: first } })),
    ).toBe("integration.errors.call-not-found");
    expect(
      codeOf(await svcB.query(END_CALL, { variables: { callId: first } })),
    ).toBe("integration.errors.call-not-found");
    expect(
      codeOf(
        await svcA.query(LIST_CALLS, { variables: { namespace: "bad space" } }),
      ),
    ).toBe("integration.errors.invalid-namespace");
  });

  test("guards: the calls scope, no member, no anonymous", async () => {
    const kit = authApp(undefined, { wavix });
    const { key } = await issue(kit, "messages-only", ["messages"]);
    expect(
      codeOf(
        await kit
          .client(key)
          .query(CREATE_CALL, { variables: { input: call() } }),
      ),
    ).toBe("integration.errors.scope-denied");
    const ada = kit.client((await signedInAccount(kit)).token);
    expect(
      codeOf(await ada.query(CREATE_CALL, { variables: { input: call() } })),
    ).toBe("auth.errors.forbidden");
    expect(
      codeOf(
        await kit.client().query(CREATE_CALL, { variables: { input: call() } }),
      ),
    ).toBe("auth.errors.unauthenticated");
    const full = await issue(kit, "consumer-c");
    expect(
      codeOf(
        await kit.client(full.key).query(CREATE_CALL, {
          variables: {
            input: {
              ...call(),
              participants: [person("twin", "HOST"), person("twin", "GUEST")],
            },
          },
        }),
      ),
    ).toBe("integration.errors.invalid-participants");
  });
});
