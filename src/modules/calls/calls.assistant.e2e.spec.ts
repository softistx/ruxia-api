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
  await appMongo.db.personas.raw.deleteMany({ ownerId: { $in: made } });
  await appMongo.db.groups.raw.deleteMany({
    "members.memberId": { $in: made },
  });
});

type Body = {
  data?: Record<string, unknown>;
  errors?: { extensions?: { code?: string } }[];
};

// An assistant in a group's call over /graphql: listed, invited, dismissed.
test("invite and dismiss an assistant in a group call", async () => {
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
  made.push(ada.userId);
  const groupId = new ObjectId().toHexString();
  await appMongo.as(ada.userId).db.groups.create({
    _id: groupId,
    name: "Crew",
    members: [{ memberId: ada.userId, role: "ADMIN", joinedAt: new Date() }],
    mutedBy: [],
  });
  const personaId = String(
    (
      await appMongo.as(ada.userId).db.personas.create({
        name: "Iris",
        ownerId: ada.userId,
        type: "assistant",
        defaultModelId: "m",
      } as never)
    )._id,
  );
  const post = async (query: string, variables: object) =>
    (await (
      await graphqlPost(kit.app, JSON.stringify({ query, variables }), {
        authorization: `Bearer ${ada.token}`,
      })
    ).json()) as Body;

  const started = await post(
    "mutation($c: ID!) { startCallRoom(conversationId: $c, kind: AUDIO) { agentUser room { id assistant { personaId } } } }",
    { c: groupId },
  );
  expect(started.data).toMatchObject({
    startCallRoom: { agentUser: "agent", room: { assistant: null } },
  });
  const { room } = (started.data?.["startCallRoom"] ?? {}) as {
    room: { id: string };
  };

  const listed = await post(
    "query($id: ID!) { roomAssistantCandidates(roomId: $id) { personaId name source wakeName } }",
    { id: room.id },
  );
  expect(listed.data).toEqual({
    roomAssistantCandidates: [
      { personaId, name: "Iris", source: "MINE", wakeName: "Iris" },
    ],
  });

  const assistant =
    "{ assistant { personaId name invitedBy voice writes wakeName outOfBudget mayManage } }";
  const invited = await post(
    `mutation($id: ID!, $p: ID!) { inviteRoomAssistant(roomId: $id, personaId: $p) ${assistant} }`,
    { id: room.id, p: personaId },
  );
  expect(invited.data).toEqual({
    inviteRoomAssistant: {
      assistant: {
        personaId,
        name: "Iris",
        invitedBy: ada.userId,
        voice: false,
        writes: true,
        wakeName: "Iris",
        outOfBudget: false,
        mayManage: true,
      },
    },
  });

  const dismissed = await post(
    `mutation($id: ID!) { dismissRoomAssistant(roomId: $id) ${assistant} }`,
    { id: room.id },
  );
  expect(dismissed.data).toEqual({ dismissRoomAssistant: { assistant: null } });
});
