import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { authApp, signedInAccount } from "~/auth";
import { codeOf } from "~/fixtures";
import { graphql } from "~/generated/graphql";
import { appMongo } from "../../config/db";
import { noWavix, type WavixPorts } from "../voice/voice.wavix";

const CREATE_APP = graphql(`
  mutation IntegrationFloorApp($name: String!, $scopes: [IntegrationScope!]!) {
    createIntegrationApp(name: $name, scopes: $scopes) { id }
  }
`);
const CREATE_KEY = graphql(`
  mutation IntegrationFloorKey($appId: ID!) {
    createIntegrationKey(appId: $appId) { key }
  }
`);
const CREATE_CLASS = graphql(`
  mutation IntegrationFloorCreate($input: CreateIntegrationCallInput!) {
    createIntegrationCall(input: $input) { id }
  }
`);
const JOIN = graphql(`
  mutation IntegrationFloorJoin($input: JoinIntegrationCallInput!) {
    joinIntegrationCall(input: $input) {
      user publish screenUser peerUsers
      live { url token expiresAt }
    }
  }
`);
const HAND = graphql(`
  mutation IntegrationFloorHand($callId: ID!, $person: IntegrationCallPersonInput!, $raised: Boolean!) {
    setIntegrationCallHand(callId: $callId, person: $person, raised: $raised) {
      hands { iss sub raisedAt }
    }
  }
`);
const GRANT = graphql(`
  mutation IntegrationFloorGrant($callId: ID!, $by: IntegrationCallPersonInput!, $to: IntegrationCallPersonInput!, $media: [CallMedia!]!) {
    grantIntegrationCallFloor(callId: $callId, by: $by, to: $to, media: $media) {
      hands { sub }
      floor { iss sub media since }
    }
  }
`);
const REVOKE = graphql(`
  mutation IntegrationFloorRevoke($callId: ID!, $by: IntegrationCallPersonInput!, $from: IntegrationCallPersonInput!) {
    revokeIntegrationCallFloor(callId: $callId, by: $by, from: $from) {
      floor { sub }
    }
  }
`);
const MUTE = graphql(`
  mutation IntegrationFloorMute($callId: ID!, $by: IntegrationCallPersonInput!, $person: IntegrationCallPersonInput!, $media: [CallMedia!]!) {
    muteIntegrationCallParticipant(callId: $callId, by: $by, person: $person, media: $media) {
      floor { sub media }
    }
  }
`);
const END = graphql(`
  mutation IntegrationFloorEnd($callId: ID!) {
    endIntegrationCall(callId: $callId) { id }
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

const wavix: WavixPorts = {
  ...noWavix,
  minter: {
    mint: async () => "agent",
    mintForTransports: async () => ({ webtransport: "wt", websocket: "ws" }),
  },
  relayUrl: (room) => `https://relay.test/wavix/ruxia/${room}`,
};

const ISS = "https://id.example";
const who = (sub: string) => ({ iss: ISS, sub });
const person = (sub: string, role: "HOST" | "GUEST") => ({
  ...who(sub),
  displayName: `Person ${sub}`,
  role,
});

async function setup() {
  const kit = authApp(undefined, { wavix });
  const zoe = kit.client((await signedInAccount(kit, { role: "admin" })).token);
  const app = (
    await zoe.query(CREATE_APP, {
      variables: { name: "floor-e2e", scopes: ["calls"] },
    })
  ).data?.createIntegrationApp;
  const service = kit.client(
    (await zoe.query(CREATE_KEY, { variables: { appId: app?.id as string } }))
      .data?.createIntegrationKey.key as string,
  );
  const made = await service.query(CREATE_CLASS, {
    variables: {
      input: {
        namespace: "school",
        ref: "lesson",
        kind: "VIDEO" as const,
        mode: "CLASS" as const,
        participants: [person("teacher", "HOST"), person("kid", "GUEST")],
      },
    },
  });
  return {
    kit,
    service,
    callId: made.data?.createIntegrationCall.id as string,
  };
}

describe("hands and the floor over /graphql", () => {
  test("a hand goes up, the floor is given, muted and taken back", async () => {
    const { service, callId } = await setup();
    const up = await service.query(HAND, {
      variables: { callId, person: who("kid"), raised: true },
    });
    expect(up.data?.setIntegrationCallHand.hands.map((h) => h.sub)).toEqual([
      "kid",
    ]);
    const given = await service.query(GRANT, {
      variables: {
        callId,
        by: who("teacher"),
        to: who("kid"),
        media: ["AUDIO", "VIDEO"],
      },
    });
    expect(given.data?.grantIntegrationCallFloor).toMatchObject({
      hands: [],
      floor: [{ sub: "kid", media: ["AUDIO", "VIDEO"] }],
    });
    const joined = await service.query(JOIN, {
      variables: { input: { callId, iss: ISS, sub: "kid" } },
    });
    expect(joined.data?.joinIntegrationCall.publish).toEqual([
      "AUDIO",
      "VIDEO",
    ]);
    const muted = await service.query(MUTE, {
      variables: {
        callId,
        by: who("teacher"),
        person: who("kid"),
        media: ["AUDIO"],
      },
    });
    expect(muted.data?.muteIntegrationCallParticipant.floor).toEqual([
      { sub: "kid", media: ["VIDEO"] },
    ]);
    const back = await service.query(REVOKE, {
      variables: { callId, by: who("teacher"), from: who("kid") },
    });
    expect(back.data?.revokeIntegrationCallFloor.floor).toEqual([]);
  });

  test("a guest cannot give the floor, and a host cannot hold it", async () => {
    const { service, callId } = await setup();
    const give = (by: string, to: string) =>
      service.query(GRANT, {
        variables: { callId, by: who(by), to: who(to), media: ["AUDIO"] },
      });
    expect(codeOf(await give("kid", "kid"))).toBe(
      "integration.errors.not-host",
    );
    expect(codeOf(await give("teacher", "teacher"))).toBe(
      "integration.errors.host-has-floor",
    );
  });
});

describe("GET /integration/calls/:callId/live", () => {
  const open = (
    kit: ReturnType<typeof authApp>,
    callId: string,
    token: string,
    signal?: AbortSignal,
  ) =>
    Promise.resolve(
      kit.app.fetch(
        new Request(`https://api.ruxia.test/integration/calls/${callId}/live`, {
          headers: { authorization: `Bearer ${token}` },
          ...(signal && { signal }),
        }),
      ),
    );

  test("streams the call's events to a listed participant until it ends", async () => {
    const { kit, service, callId } = await setup();
    const joined = await service.query(JOIN, {
      variables: { input: { callId, iss: ISS, sub: "kid" } },
    });
    const live = joined.data?.joinIntegrationCall.live;
    expect(live?.url).toEndWith(`/integration/calls/${callId}/live`);
    const abort = new AbortController();
    const response = await open(
      kit,
      callId,
      live?.token as string,
      abort.signal,
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    await Bun.sleep(20);
    await service.query(HAND, {
      variables: { callId, person: who("kid"), raised: true },
    });
    await service.query(END, { variables: { callId } });
    const text = await new Response(response.body).text();
    expect(text).toContain('"type":"hand"');
    expect(text).toContain(`"sub":"kid"`);
    expect(text).toContain('"type":"ended"');
    expect(text).toContain(`"reason":"REQUESTED"`);
    abort.abort();
  });

  test("refuses a missing, foreign or stale token, and an ended call", async () => {
    const { kit, service, callId } = await setup();
    const joined = await service.query(JOIN, {
      variables: { input: { callId, iss: ISS, sub: "kid" } },
    });
    const token = joined.data?.joinIntegrationCall.live.token as string;
    expect((await open(kit, callId, "")).status).toBe(401);
    expect((await open(kit, callId, `${token}x`)).status).toBe(401);
    expect((await open(kit, "66b0c0ffee0000000000c001", token)).status).toBe(
      401,
    );
    await service.query(END, { variables: { callId } });
    const ended = await open(kit, callId, token);
    expect(ended.status).toBe(401);
    expect(JSON.stringify(await ended.json())).toContain(
      "integration.errors.live-unauthorized",
    );
  });
});
