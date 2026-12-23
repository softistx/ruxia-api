import { afterAll, describe, expect, test } from "bun:test";
import { codeOf, roomsKit } from "~/call-rooms";
import type { Viewer } from "../../auth/viewer";
import { appMongo } from "../../config/db";
import { Throttled } from "../../limits/ports";
import { GroupsService } from "../social/services/groups.service";
import { pairKey } from "../social/social.rules";
import { noWavix, type WavixPorts } from "../voice/voice.wavix";
import type { AssistantAgent } from "./calls.assistant.agent";
import { CallAssistantService } from "./calls.assistant.service";
import { dismissRoomAssistant } from "./calls.rooms.utils";
import { CallsService } from "./calls.service";

const owners: string[] = [];
const kits: ReturnType<typeof roomsKit>[] = [];

afterAll(async () => {
  await appMongo.db.personas.raw.deleteMany({ ownerId: { $in: owners } });
  await appMongo.db.calls.raw.deleteMany({ callerId: { $in: owners } });
  await appMongo.db.friendships.raw.deleteMany({
    requesterId: { $in: owners },
  });
  for (const rooms of kits) await rooms.cleanUp();
});

type Options = { limited?: boolean; agent?: Partial<AssistantAgent> };

function kit(options: Options = {}) {
  const rooms = roomsKit();
  kits.push(rooms);
  const member = () => {
    const id = rooms.member();
    owners.push(id);
    return id;
  };
  const stopped: (string | null)[] = [];
  const ended: string[] = [];
  const agent: AssistantAgent = {
    start: async () => null,
    stop: async (id) => {
      stopped.push(id);
    },
    ...options.agent,
  };
  const wavix: WavixPorts = {
    ...noWavix,
    transcriber: {
      ...noWavix.transcriber,
      stop: async (id) => {
        ended.push(id);
      },
    },
    minter: {
      mint: async () => "agent",
      mintForTransports: async () => ({ webtransport: "wt", websocket: "ws" }),
    },
    relayUrl: (room) => `https://relay.test/${room}`,
  };
  const events = rooms.events;
  const calls = (id: string) =>
    new CallsService(
      {
        mongo: appMongo,
        wavix,
        graph: {
          blocked: async () => false,
          cards: async (_: string, ids: readonly string[]) =>
            ids.map((memberId) => ({
              memberId,
              handle: null,
              name: "Friend",
              bio: "",
              pictureUrl: null,
              relationship: "FRIEND" as const,
              requestId: null,
              handleChangeableAt: null,
            })),
        },
        events,
        notices: { publish: async () => {}, withdraw: async () => {} },
        limit: () => async () => {},
        summaries: { enqueue: async () => {} },
        now: () => new Date(),
      },
      { id, locale: "fr" } as Viewer,
    );
  const as = (id: string) => {
    const viewer = { id, locale: "fr" } as Viewer;
    const assistant = new CallAssistantService(
      {
        mongo: appMongo,
        events,
        agent,
        limit: () => async () => {
          if (options.limited) throw new Throttled("assistant-invites", 30);
        },
        now: () => new Date(),
        calls: calls(id),
        rooms: rooms.as(id),
        groups: new GroupsService(appMongo, {} as never, {} as never, viewer),
        models: { requireAvailable: async () => ({ provider: "p" }) as never },
        withinBudget: async () => true,
      },
      viewer,
    );
    return { assistant, calls: calls(id), rooms: rooms.as(id) };
  };
  const persona = async (
    ownerId: string,
    name: string,
    extra: { type?: "assistant" | "companion"; mature?: boolean } = {},
  ) =>
    String(
      (
        await appMongo.as(ownerId).db.personas.create({
          name,
          ownerId,
          type: "assistant",
          defaultModelId: "m",
          ...extra,
        } as never)
      )._id,
    );
  const addToGroup = (groupId: string, personaId: string, by: string) =>
    appMongo.db.groups.raw.updateOne(
      { _id: groupId },
      {
        $push: {
          personas: {
            personaId,
            invitedBy: by,
            respondsToAll: false,
            addedAt: new Date(),
          },
        },
      },
    );
  // An open group call with all of `members` in it; the first is the admin.
  const room = async (size = 2) => {
    const members = Array.from({ length: size }, member);
    const groupId = await rooms.group(members);
    const [admin, ...others] = members as [string, ...string[]];
    const started = await rooms.as(admin).start(groupId, "AUDIO");
    const id = String(started.room._id);
    for (const other of others) await rooms.as(other).join(id);
    return { id, groupId, members };
  };
  const answered = async () => {
    const [a, b] = [member(), member()];
    await appMongo.as(a).db.friendships.create({
      _id: pairKey(a, b),
      requesterId: a,
      addresseeId: b,
      status: "ACCEPTED",
    });
    const join = await calls(a).start(b, "AUDIO");
    const id = String(join.call._id);
    await calls(b).answer(id);
    return { a, b, id };
  };
  return {
    as,
    rooms,
    member,
    persona,
    addToGroup,
    room,
    answered,
    stopped,
    ended,
  };
}

const stored = async (id: string) =>
  (await appMongo.db.callRooms.findById(id))?.assistantPersonaId ?? null;

describe("CallAssistantService candidates", () => {
  test("a group's and the viewer's assistants, never a companion", async () => {
    const k = kit();
    const { id, groupId, members } = await k.room();
    const [a, b] = members as [string, string];
    const shared = await k.persona(b, "Sage Martin");
    await k.addToGroup(groupId, shared, b);
    const mine = await k.persona(a, "Iris");
    const short = await k.persona(a, "Al");
    await k.persona(a, "Nova", { type: "companion" });
    await k.persona(a, "Rouge", { mature: true });
    const listed = await k.as(a).assistant.roomCandidates(id);
    expect(listed.map((c) => [c.personaId, c.source, c.wakeName])).toEqual([
      [shared, "CONVERSATION", "Sage"],
      [short, "MINE", null],
      [mine, "MINE", "Iris"],
    ]);
  });

  test("another member's own, a companion and a mature one are refused", async () => {
    const k = kit();
    const { id, groupId, members } = await k.room();
    const [a, b] = members as [string, string];
    const refused = [
      await k.persona(b, "Private"),
      await k.persona(a, "Nova", { type: "companion" }),
      await k.persona(a, "Rouge", { mature: true }),
    ];
    for (const personaId of refused) {
      expect(
        await codeOf(k.as(a).assistant.inviteRoom(id, personaId, false)),
      ).toBe("calls.errors.assistant-not-allowed");
    }
    await appMongo.db.groups.raw.updateOne(
      { _id: groupId },
      { $set: { adultsOnly: true } },
    );
    const invited = await k
      .as(a)
      .assistant.inviteRoom(id, refused[2] as string, false);
    expect(invited.assistantPersonaId).toBe(refused[2] as string);
  });

  test("a 1:1 call takes only the viewer's own, never mature", async () => {
    const k = kit();
    const { a, b, id } = await k.answered();
    const mine = await k.persona(a, "Iris");
    await k.persona(a, "Rouge", { mature: true });
    const theirs = await k.persona(b, "Sage");
    expect(
      (await k.as(a).assistant.candidates(id)).map((c) => c.personaId),
    ).toEqual([mine]);
    expect(await codeOf(k.as(a).assistant.invite(id, theirs, false))).toBe(
      "calls.errors.assistant-not-allowed",
    );
  });

  test("outside the call: not found, or not a participant", async () => {
    const k = kit();
    const room = await k.room();
    const call = await k.answered();
    const stranger = k.member();
    for (const attempt of [
      () => k.as(stranger).assistant.roomCandidates(room.id),
      () => k.as(stranger).assistant.dismissRoom(room.id),
      () => k.as(stranger).assistant.candidates(call.id),
      () => k.as(stranger).assistant.dismiss(call.id),
    ]) {
      expect(await codeOf(attempt())).toBe("calls.errors.not-found");
    }
    const b = room.members[1] as string;
    await k.as(b).rooms.leave(room.id);
    expect(await codeOf(k.as(b).assistant.roomCandidates(room.id))).toBe(
      "calls.errors.not-participant",
    );
  });
});

describe("CallAssistantService invite and dismiss", () => {
  test("of two invitations at once, one wins", async () => {
    const k = kit();
    const { id, members } = await k.room();
    const [a, b] = members as [string, string];
    const first = await k.persona(a, "Iris");
    const second = await k.persona(b, "Sage");
    const codes = await Promise.all([
      codeOf(k.as(a).assistant.inviteRoom(id, first, false)),
      codeOf(k.as(b).assistant.inviteRoom(id, second, false)),
    ]);
    expect(codes.toSorted()).toEqual(["calls.errors.assistant-taken", "none"]);
  });

  test("only the inviter or a moderator replaces, writes or dismisses", async () => {
    const k = kit();
    const { id, members } = await k.room(3);
    const [admin, b, c] = members as [string, string, string];
    const first = await k.persona(b, "Iris");
    const other = await k.persona(c, "Sage");
    await k.as(b).assistant.inviteRoom(id, first, false);
    for (const attempt of [
      () => k.as(c).assistant.dismissRoom(id),
      () => k.as(c).assistant.setRoomWriting(id, false),
    ]) {
      expect(await codeOf(attempt())).toBe(
        "calls.errors.assistant-not-manager",
      );
    }
    expect(await codeOf(k.as(c).assistant.inviteRoom(id, other, true))).toBe(
      "calls.errors.assistant-taken",
    );
    const quiet = await k.as(admin).assistant.setRoomWriting(id, false);
    expect(quiet.assistantWrites).toBe(false);
    const view = await k.as(c).assistant.ofRoom(quiet);
    expect(view).toMatchObject({
      personaId: first,
      name: "Iris",
      invitedBy: b,
      voice: false,
      writes: false,
      mayManage: false,
      outOfBudget: false,
    });
    const gone = await k.as(b).assistant.dismissRoom(id);
    expect(gone.assistantPersonaId ?? null).toBeNull();
    await k.as(c).assistant.dismissRoom(id);
  });

  test("either party of a 1:1 dismisses; the inviter turns writing off", async () => {
    const k = kit();
    const { a, b, id } = await k.answered();
    const mine = await k.persona(a, "Iris");
    await k.as(a).assistant.invite(id, mine, false);
    expect(await codeOf(k.as(b).assistant.setWriting(id, false))).toBe(
      "calls.errors.assistant-not-manager",
    );
    const off = await k.as(a).assistant.setWriting(id, false);
    expect(off.assistantWrites).toBe(false);
    const gone = await k.as(b).assistant.dismiss(id);
    expect(gone.assistantPersonaId ?? null).toBeNull();
  });

  test("invitations are limited", async () => {
    const k = kit({ limited: true });
    const { a, id } = await k.answered();
    const mine = await k.persona(a, "Iris");
    expect(await codeOf(k.as(a).assistant.invite(id, mine, false))).toBe(
      "calls.errors.too-many-assistants",
    );
  });

  test("a voice is kept and stopped; a failed start keeps writing", async () => {
    const voiced = kit({ agent: { start: async () => "session-1" } });
    const first = await voiced.answered();
    const mine = await voiced.persona(first.a, "Iris");
    const on = await voiced.as(first.a).assistant.invite(first.id, mine, false);
    expect(on).toMatchObject({
      assistantVoice: true,
      assistantSessionId: "session-1",
    });
    await voiced.as(first.a).assistant.dismiss(first.id);
    expect(voiced.stopped).toEqual(["session-1"]);

    const broken = kit({
      agent: {
        start: async () => {
          throw new Error("down");
        },
      },
    });
    const second = await broken.answered();
    const other = await broken.persona(second.a, "Iris");
    const written = await broken
      .as(second.a)
      .assistant.invite(second.id, other, false);
    expect(written).toMatchObject({
      assistantPersonaId: other,
      assistantVoice: false,
    });
  });
});

describe("the assistant leaves", () => {
  const invited = async () => {
    const k = kit();
    const room = await k.room(3);
    const [admin, b, c] = room.members as [string, string, string];
    const personaId = await k.persona(b, "Iris");
    await k.as(b).assistant.inviteRoom(room.id, personaId, false);
    return { k, ...room, admin, b, c, personaId };
  };

  test("with its inviter leaving", async () => {
    const { k, id, b } = await invited();
    await k.as(b).rooms.leave(id);
    expect(await stored(id)).toBeNull();
  });

  test("with its inviter removed", async () => {
    const { k, id, admin, b } = await invited();
    await k.as(admin).rooms.remove(id, b);
    expect(await stored(id)).toBeNull();
  });

  test("but not with another member leaving", async () => {
    const { k, id, c, personaId } = await invited();
    await k.as(c).rooms.leave(id);
    expect(await stored(id)).toBe(personaId);
  });

  test("with its inviter dropped by the sweep", async () => {
    const { k, id, personaId, admin, c } = await invited();
    expect(await stored(id)).toBe(personaId);
    k.rooms.at(60);
    await k.as(admin).rooms.join(id);
    await k.as(c).rooms.join(id);
    k.rooms.at(100);
    await k.rooms.sweep().tick();
    expect(await stored(id)).toBeNull();
  });

  test("with the room ended for all", async () => {
    const { k, id, admin } = await invited();
    await k.as(admin).rooms.end(id);
    expect(await stored(id)).toBeNull();
  });

  test("with its persona taken out of the conversation", async () => {
    const { k, id, groupId, admin, personaId } = await invited();
    await dismissRoomAssistant(
      {
        mongo: appMongo,
        events: k.rooms.events,
        now: () => new Date(),
        transcriber: { stop: async () => {} },
      },
      groupId,
      personaId,
    );
    expect(await stored(id)).toBeNull();
    expect(admin).toBeDefined();
  });

  test("with a 1:1 call ended", async () => {
    const k = kit();
    const { a, b, id } = await k.answered();
    const mine = await k.persona(a, "Iris");
    await k.as(a).assistant.invite(id, mine, false);
    const over = await k.as(b).calls.end(id);
    expect(over.assistantPersonaId ?? null).toBeNull();
    expect(over.assistantBy ?? null).toBeNull();
    expect(await codeOf(k.as(a).assistant.invite(id, mine, false))).toBe(
      "calls.errors.ended",
    );
  });

  test("its voice session is stopped on every way out", async () => {
    let sessions = 0;
    const k = kit({ agent: { start: async () => `voice-${++sessions}` } });
    const room = await k.room(3);
    const [admin, b] = room.members as [string, string];
    const personaId = await k.persona(b, "Iris");
    await k.as(b).assistant.inviteRoom(room.id, personaId, false);
    await k.as(b).rooms.leave(room.id);
    await k.as(b).rooms.join(room.id);
    await k.as(b).assistant.inviteRoom(room.id, personaId, false);
    await k.as(admin).rooms.end(room.id);
    expect(k.rooms.stopped).toEqual(["voice-1", "voice-2"]);

    const { a, b: other, id } = await k.answered();
    const mine = await k.persona(a, "Iris");
    await k.as(a).assistant.invite(id, mine, false);
    await k.as(other).calls.end(id);
    expect(k.ended).toEqual(["voice-3"]);
  });
});
