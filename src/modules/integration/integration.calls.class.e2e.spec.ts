import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { authApp, signedInAccount } from "~/auth";
import { codeOf } from "~/fixtures";
import { graphql } from "~/generated/graphql";
import { appMongo } from "../../config/db";
import { noWavix, type WavixPorts } from "../voice/voice.wavix";

const CREATE_APP = graphql(`
  mutation IntegrationClassApp($name: String!, $scopes: [IntegrationScope!]!) {
    createIntegrationApp(name: $name, scopes: $scopes) { id }
  }
`);

const CREATE_KEY = graphql(`
  mutation IntegrationClassKey($appId: ID!) {
    createIntegrationKey(appId: $appId) { key }
  }
`);

const CREATE_CLASS = graphql(`
  mutation IntegrationClassCreate($input: CreateIntegrationCallInput!) {
    createIntegrationCall(input: $input) {
      id mode participantCount
      participants { sub role }
    }
  }
`);

const ADD_PEOPLE = graphql(`
  mutation IntegrationClassAdd($callId: ID!, $participants: [IntegrationCallParticipantInput!]!) {
    addIntegrationCallParticipants(callId: $callId, participants: $participants) {
      id participantCount
    }
  }
`);

const REMOVE_PEOPLE = graphql(`
  mutation IntegrationClassRemove($callId: ID!, $people: [IntegrationCallPersonInput!]!) {
    removeIntegrationCallParticipants(callId: $callId, people: $people) {
      id participantCount
    }
  }
`);

const JOIN_CLASS = graphql(`
  mutation IntegrationClassJoin($input: JoinIntegrationCallInput!) {
    joinIntegrationCall(input: $input) {
      user peerUsers publish screenUser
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
      return { webtransport: "wt", websocket: "ws" };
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
const classInput = (ref = "lesson-1") => ({
  namespace: "school",
  ref,
  kind: "VIDEO" as const,
  mode: "CLASS" as const,
  participants: [person("teacher", "HOST"), person("kid", "GUEST")],
});

async function issue(
  kit: ReturnType<typeof authApp>,
  name: string,
  scopes: ("calls" | "messages")[] = ["calls"],
) {
  const zoe = kit.client((await signedInAccount(kit, { role: "admin" })).token);
  const app = (
    await zoe.query(CREATE_APP, {
      variables: { name, scopes },
    })
  ).data?.createIntegrationApp;
  return (
    await zoe.query(CREATE_KEY, { variables: { appId: app?.id as string } })
  ).data?.createIntegrationKey.key as string;
}

describe("class calls over /graphql", () => {
  test("a class is made, joined by role, and its roster changes", async () => {
    minted.length = 0;
    const kit = authApp(undefined, { wavix });
    const service = kit.client(await issue(kit, "class-a"));
    const made = (
      await service.query(CREATE_CLASS, { variables: { input: classInput() } })
    ).data?.createIntegrationCall;
    expect(made).toMatchObject({ mode: "CLASS", participantCount: 2 });
    const callId = made?.id as string;

    const added = await service.query(ADD_PEOPLE, {
      variables: { callId, participants: [person("kid2", "GUEST")] },
    });
    expect(added.data?.addIntegrationCallParticipants.participantCount).toBe(3);

    const join = async (sub: string) =>
      (
        await service.query(JOIN_CLASS, {
          variables: { input: { callId, iss: ISS, sub } },
        })
      ).data?.joinIntegrationCall;
    const teacher = await join("teacher");
    const kid = await join("kid2");
    expect(teacher?.publish).toEqual(["AUDIO", "VIDEO", "SCREEN"]);
    expect(teacher?.screenUser).toBe(`${teacher?.user}-screen`);
    expect(kid?.publish).toEqual([]);
    expect(kid?.screenUser).toBeNull();
    expect(kid?.peerUsers).toEqual([teacher?.user as string]);
    expect(minted.at(-1)).toMatchObject({ pubs: [] });

    const removed = await service.query(REMOVE_PEOPLE, {
      variables: { callId, people: [{ iss: ISS, sub: "kid2" }] },
    });
    expect(
      removed.data?.removeIntegrationCallParticipants.participantCount,
    ).toBe(2);
    expect(
      codeOf(
        await service.query(REMOVE_PEOPLE, {
          variables: { callId, people: [{ iss: ISS, sub: "teacher" }] },
        }),
      ),
    ).toBe("integration.errors.last-host");
    expect(
      codeOf(
        await service.query(JOIN_CLASS, {
          variables: { input: { callId, iss: ISS, sub: "kid2" } },
        }),
      ),
    ).toBe("integration.errors.not-participant");
  });

  test("a class without a host, a meeting roster change and the guards are refused", async () => {
    const kit = authApp(undefined, { wavix });
    const service = kit.client(await issue(kit, "class-a"));
    expect(
      codeOf(
        await service.query(CREATE_CLASS, {
          variables: {
            input: { ...classInput(), participants: [person("kid", "GUEST")] },
          },
        }),
      ),
    ).toBe("integration.errors.invalid-class-participants");
    const meeting = (
      await service.query(CREATE_CLASS, {
        variables: {
          input: {
            namespace: "school",
            ref: "m",
            kind: "AUDIO" as const,
            participants: [person("a", "HOST"), person("b", "GUEST")],
          },
        },
      })
    ).data?.createIntegrationCall;
    expect(meeting?.mode).toBe("MEETING");
    expect(
      codeOf(
        await service.query(ADD_PEOPLE, {
          variables: {
            callId: meeting?.id as string,
            participants: [person("c", "GUEST")],
          },
        }),
      ),
    ).toBe("integration.errors.not-class-call");

    const messagesOnly = kit.client(await issue(kit, "class-b", ["messages"]));
    expect(
      codeOf(
        await messagesOnly.query(ADD_PEOPLE, {
          variables: {
            callId: meeting?.id as string,
            participants: [person("c", "GUEST")],
          },
        }),
      ),
    ).toBe("integration.errors.scope-denied");
    expect(
      codeOf(
        await kit.client().query(REMOVE_PEOPLE, {
          variables: {
            callId: meeting?.id as string,
            people: [{ iss: ISS, sub: "b" }],
          },
        }),
      ),
    ).toBe("auth.errors.unauthenticated");
  });
});
