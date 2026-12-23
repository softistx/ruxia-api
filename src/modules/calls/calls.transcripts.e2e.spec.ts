import { afterAll, expect, test } from "bun:test";
import { graphqlPost } from "~/app";
import { authApp, signedInAccount } from "~/auth";
import { appMongo } from "../../config/db";
import { directSealer } from "../../config/direct";
import { transcriptSealer } from "../../config/transcripts";
import { unthrottled } from "../../limits/throttle";
import { localDirectEvents } from "../social/direct.events";
import { CallSummaryPosts } from "../social/services/call-summary-posts.service";
import { pairKey } from "../social/social.rules";
import { noWavix } from "../voice/voice.wavix";
import { CallsPurge } from "./calls.purge";
import {
  CallSummaries,
  type CallSummaryJob,
  CallTranscriptLines,
} from "./calls.summary.service";

const made: string[] = [];

afterAll(async () => {
  await appMongo.db.calls.raw.deleteMany({ callerId: { $in: made } });
  await appMongo.db.callTranscripts.raw.deleteMany({
    speakerId: { $in: made },
  });
  await appMongo.db.friendships.raw.deleteMany({ requesterId: { $in: made } });
});

type Body = {
  data?: Record<string, unknown>;
  errors?: { extensions?: { code?: string } }[];
};

// A transcriber that hears one sentence as soon as it starts, and posts it as
// the agent would.
test("a call is transcribed through the agent's route, then purged", async () => {
  const sent: Response[] = [];
  let speaker = "";
  let post: (body: object, bearer?: string) => Promise<Response>;
  const queued: CallSummaryJob[] = [];
  const kit = authApp(unthrottled, {
    callSummaries: {
      enqueue: async (job) => {
        queued.push(job);
      },
    },
    brainCredential: { accepts: (bearer) => bearer === "agent-secret" },
    wavix: {
      ...noWavix,
      minter: {
        mint: async () => "agent",
        mintForTransports: async () => ({
          webtransport: "wt",
          websocket: "ws",
        }),
      },
      relayUrl: (room: string) => `https://relay.test/${room}`,
      transcriber: {
        start: async ({ room }) => {
          // The session id is known to the app once this answers.
          setTimeout(async () => {
            sent.push(
              await post({
                session: "s-e2e",
                room,
                speaker,
                segment: 1,
                language: "fr",
                text: "Bonjour",
                startMs: 0,
                endMs: 500,
              }),
            );
          }, 50);
          return { id: "s-e2e" };
        },
        stop: async () => {},
      },
    },
  });
  post = async (body, bearer = "agent-secret") =>
    kit.app.fetch(
      new Request("http://localhost/calls/transcripts", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${bearer}`,
        },
        body: JSON.stringify(body),
      }),
    );
  const ada = await signedInAccount(kit, { name: "Ada" });
  const bob = await signedInAccount(kit, { name: "Bob" });
  made.push(ada.userId, bob.userId);
  speaker = `u-${ada.userId}`;
  await appMongo.as(ada.userId).db.friendships.create({
    _id: pairKey(ada.userId, bob.userId),
    requesterId: ada.userId,
    addresseeId: bob.userId,
    status: "ACCEPTED",
  });
  const gql = async (query: string, variables: object, token: string) =>
    (await (
      await graphqlPost(kit.app, JSON.stringify({ query, variables }), {
        authorization: `Bearer ${token}`,
      })
    ).json()) as Body;

  const rung = await gql(
    "mutation RingForCaptions($m: ID!) { startCall(memberId: $m, kind: AUDIO) { call { id } } }",
    { m: bob.userId },
    ada.token,
  );
  const { startCall } = rung.data as { startCall: { call: { id: string } } };
  const id = startCall.call.id;
  await gql(
    "mutation AnswerForCaptions($id: ID!) { answerCall(callId: $id) { room } }",
    { id },
    bob.token,
  );
  const on = await gql(
    "mutation StartCaptions($id: ID!) { startTranscription(callId: $id) { transcribing transcriptionStartedBy transcribingSince captionLanguage } }",
    { id },
    ada.token,
  );
  expect(on.data?.["startTranscription"]).toMatchObject({
    transcribing: true,
    transcriptionStartedBy: ada.userId,
    captionLanguage: null,
  });
  const captioned = await gql(
    'mutation ReadCaptions($id: ID!) { setCallCaptions(callId: $id, language: "fr") { transcribing transcriptionStartedBy transcribingSince captionLanguage } }',
    { id },
    bob.token,
  );
  expect(captioned.data?.["setCallCaptions"]).toMatchObject({
    captionLanguage: "fr",
  });

  for (let attempt = 0; attempt < 100 && sent.length === 0; attempt++) {
    await Bun.sleep(20);
  }
  expect(sent[0]?.status).toBe(200);
  expect((await post({}, "wrong")).status).toBe(401);
  expect((await post({})).status).toBe(400);
  const kept = await appMongo.db.callTranscripts.findMany({
    filter: { callId: id },
    limit: 10,
  });
  expect(kept).toHaveLength(1);
  expect(kept[0]?.text).not.toContain("Bonjour");

  await gql(
    "mutation HangUpCaptions($id: ID!) { endCall(callId: $id) { state } }",
    { id },
    ada.token,
  );
  expect(queued).toEqual([{ callId: id, callType: "CALL" }]);
  const posts = new CallSummaryPosts({
    mongo: appMongo,
    seal: directSealer.seal,
    events: localDirectEvents(),
    now: () => new Date(),
  });
  await new CallSummaries({
    mongo: appMongo,
    lines: new CallTranscriptLines({
      mongo: appMongo,
      unseal: transcriptSealer.unseal,
      names: async () => [],
    }),
    posts,
    runner: { run: async () => "Un bonjour." },
    optedOut: async () => new Set(),
    warn: () => {},
  }).write({ callId: id, callType: "CALL" });
  const thread = await gql(
    "query SummaryThread($c: ID!) { directMessages(conversationId: $c) { messages { kind text callSummary { callId summary transcript { speakerId text } } } } }",
    { c: pairKey(ada.userId, bob.userId) },
    bob.token,
  );
  expect(thread.data?.["directMessages"]).toMatchObject({
    messages: [
      {
        kind: "CALL_SUMMARY",
        text: "Un bonjour.",
        callSummary: {
          callId: id,
          summary: "Un bonjour.",
          transcript: [{ speakerId: ada.userId, text: "Bonjour" }],
        },
      },
    ],
  });

  await new CallsPurge(appMongo, posts).ofMember(bob.userId);
  expect(await appMongo.db.callTranscripts.count({ callId: id })).toBe(0);
  expect(await posts.has(id)).toBeFalse();
});

test("the route is closed without a secret", async () => {
  const kit = authApp(unthrottled);
  const response = await kit.app.fetch(
    new Request("http://localhost/calls/transcripts", { method: "POST" }),
  );
  expect(response.status).toBe(503);
});
