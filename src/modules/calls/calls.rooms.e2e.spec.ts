import { afterAll, expect, test } from "bun:test";
import { ObjectId } from "mongodb";
import { graphqlPost } from "~/app";
import { authApp, signedInAccount } from "~/auth";
import { appMongo } from "../../config/db";
import { unthrottled } from "../../limits/throttle";
import { noWavix } from "../voice/voice.wavix";

const made: string[] = [];

afterAll(async () => {
  await appMongo.db.callRooms.raw.deleteMany({ startedBy: { $in: made } });
  await appMongo.db.groups.raw.deleteMany({
    "members.memberId": { $in: made },
  });
});

type Body = {
  data?: Record<string, unknown>;
  errors?: { extensions?: { code?: string } }[];
};

// A group's call over /graphql: started, joined, left and ended.
test("start, join, leave, end a group call over /graphql", async () => {
  const kit = authApp(unthrottled, {
    wavix: {
      ...noWavix,
      minter: {
        mint: async () => "agent",
        mintForTransports: async () => ({
          webtransport: "wt",
          websocket: "ws",
        }),
      },
      relayUrl: (room: string) => `https://relay.test/wavix/ruxia/${room}`,
    },
  });
  const ada = await signedInAccount(kit, { name: "Ada" });
  const bob = await signedInAccount(kit, { name: "Bob" });
  made.push(ada.userId, bob.userId);
  const groupId = new ObjectId().toHexString();
  await appMongo.as(ada.userId).db.groups.create({
    _id: groupId,
    name: "Crew",
    members: [ada, bob].map((account, i) => ({
      memberId: account.userId,
      role: i === 0 ? ("ADMIN" as const) : ("MEMBER" as const),
      joinedAt: new Date(),
    })),
    mutedBy: [],
  });
  const post = async (query: string, variables: object, token: string) =>
    (await (
      await graphqlPost(kit.app, JSON.stringify({ query, variables }), {
        authorization: `Bearer ${token}`,
      })
    ).json()) as Body;
  const join = "{ room { id participantCount canModerate } relayRoom user }";

  const started = await post(
    `mutation($c: ID!) { startCallRoom(conversationId: $c, kind: AUDIO) ${join} }`,
    { c: groupId },
    ada.token,
  );
  const first = started.data?.["startCallRoom"] as { room: { id: string } };
  const id = first.room.id;
  expect(first).toMatchObject({
    room: { participantCount: 1, canModerate: true },
    relayRoom: `r-${id}`,
    user: `u-${ada.userId}`,
  });

  const joined = await post(
    `mutation($id: ID!) { joinCallRoom(id: $id) ${join} }`,
    { id },
    bob.token,
  );
  expect(joined.data).toMatchObject({
    joinCallRoom: { room: { participantCount: 2, canModerate: false } },
  });

  const share = (replace: boolean, token: string) =>
    post(
      "mutation($id: ID!, $r: Boolean) { startRoomScreenShare(roomId: $id, replace: $r) { sharerId sharingSince } }",
      { id, r: replace },
      token,
    );
  const shared = await share(false, ada.token);
  expect(shared.data).toMatchObject({
    startRoomScreenShare: { sharerId: ada.userId },
  });
  const taken = await share(false, bob.token);
  expect(taken.errors?.[0]?.extensions?.code).toBe("calls.errors.share-taken");
  const replaced = await share(true, bob.token);
  expect(replaced.data).toMatchObject({
    startRoomScreenShare: { sharerId: bob.userId },
  });
  const stopped = await post(
    "mutation($id: ID!) { stopRoomScreenShare(roomId: $id) { sharerId } }",
    { id },
    bob.token,
  );
  expect(stopped.data).toEqual({ stopRoomScreenShare: { sharerId: null } });

  const refused = await post(
    "mutation($id: ID!) { endCallRoom(id: $id) { id } }",
    { id },
    bob.token,
  );
  expect(refused.errors?.[0]?.extensions?.code).toBe(
    "calls.errors.not-moderator",
  );

  const left = await post(
    "mutation($id: ID!) { leaveCallRoom(id: $id) { state participantCount } }",
    { id },
    bob.token,
  );
  expect(left.data).toMatchObject({
    leaveCallRoom: { state: "OPEN", participantCount: 1 },
  });

  const ended = await post(
    "mutation($id: ID!) { endCallRoom(id: $id) { state endReason } }",
    { id },
    ada.token,
  );
  expect(ended.data).toMatchObject({
    endCallRoom: { state: "ENDED", endReason: "ENDED_FOR_ALL" },
  });

  const history = await post(
    "query($c: ID!) { conversationCalls(conversationId: $c) { totalCount } }",
    { c: groupId },
    bob.token,
  );
  expect(history.data).toMatchObject({
    conversationCalls: { totalCount: 1 },
  });
});
