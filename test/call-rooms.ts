import { ObjectId } from "mongodb";
import type { Viewer } from "../src/auth/viewer";
import { appMongo } from "../src/config/db";
import { Throttled } from "../src/limits/ports";
import { CallRoomsService } from "../src/modules/calls/calls.rooms.service";
import { CallRoomsSweep } from "../src/modules/calls/calls.rooms.sweep";
import type { CallSummaryJob } from "../src/modules/calls/calls.summary.service";
import type {
  NoticeEvent,
  NoticeWithdrawal,
} from "../src/modules/notifications";
import {
  type DirectEvent,
  localDirectEvents,
} from "../src/modules/social/direct.events";
import type { GroupPorts } from "../src/modules/social/groups.integrity";
import type { SocialGraph } from "../src/modules/social/services/graph.service";
import { GroupsService } from "../src/modules/social/services/groups.service";
import {
  noWavix,
  type WavixPorts,
  WavixUnavailable,
} from "../src/modules/voice/voice.wavix";
import { background } from "../src/shared/background";

// The specs' kit of the group calls: a real database and groups, a stub relay.
export function roomsKit(t0 = new Date()) {
  let clock = t0;
  const now = () => clock;
  const at = (seconds: number) => {
    clock = new Date(t0.getTime() + seconds * 1000);
  };
  const made: string[] = [];
  const member = () => {
    const id = crypto.randomUUID();
    made.push(id);
    return id;
  };
  const events = localDirectEvents();
  const notices: NoticeEvent[] = [];
  const withdrawn: NoticeWithdrawal[] = [];
  const minted: Record<string, unknown>[] = [];
  const closed: { room: string; participant: string }[] = [];
  const stopped: string[] = [];
  const summarised: CallSummaryJob[] = [];
  const flags = { down: false, limited: false };
  const wavix: WavixPorts = {
    ...noWavix,
    minter: {
      mint: async () => "agent",
      mintForTransports: async (input) => {
        if (flags.down) throw new WavixUnavailable("down");
        minted.push(input as unknown as Record<string, unknown>);
        return { webtransport: "wt", websocket: "ws" };
      },
    },
    relayUrl: (room) => `https://relay.test/wavix/ruxia/${room}`,
  };
  const graph = {
    cards: async (_viewer: string, ids: readonly string[]) =>
      ids.map((memberId) => ({
        memberId,
        handle: null,
        name: "Friend",
        bio: "",
        pictureUrl: null,
        relationship: "NONE" as const,
        requestId: null,
        handleChangeableAt: null,
      })),
  };
  const work = background();
  const ports = {
    mongo: appMongo,
    events,
    notices: {
      publish: async (event: NoticeEvent) => {
        notices.push(event);
      },
      withdraw: async (notice: NoticeWithdrawal) => {
        withdrawn.push(notice);
      },
    },
    relayAdmin: {
      closeParticipant: async (input: {
        room: string;
        participant: string;
      }) => {
        closed.push(input);
        return 1;
      },
    },
    // What the transcriber was told to stop, so a room that ends can be checked.
    transcriber: {
      stop: async (id: string) => {
        stopped.push(id);
      },
    },
    summaries: {
      enqueue: async (job: CallSummaryJob) => {
        summarised.push(job);
      },
    },
    now,
  };
  const as = (id: string) => {
    const viewer = { id, locale: "fr" } as Viewer;
    const groups = new GroupsService(
      appMongo,
      graph as unknown as SocialGraph,
      {
        adults: async (ids: readonly string[]) => new Set(ids),
      } as unknown as GroupPorts,
      viewer,
    );
    return new CallRoomsService(
      {
        ...ports,
        wavix,
        graph,
        groups,
        limit: () => async () => {
          if (flags.limited) throw new Throttled("call-starts", 30);
        },
        background: work,
      },
      viewer,
    );
  };
  const sweep = () =>
    new CallRoomsSweep({
      ...ports,
      ticker: () => () => {},
      intervalMs: 1,
      log: () => {},
    });
  const heard = (id: string) => {
    const seen: DirectEvent[] = [];
    const stop = new AbortController();
    void (async () => {
      for await (const event of events.subscribe(id, stop.signal))
        seen.push(event);
    })();
    return { seen, stop: () => stop.abort() };
  };

  // A group whose first member is its admin.
  const group = async (members: string[], mutedBy: string[] = []) => {
    const id = new ObjectId().toHexString();
    await appMongo.as(members[0] as string).db.groups.create({
      _id: id,
      name: "Crew",
      members: members.map((memberId, i) => ({
        memberId,
        role: i === 0 ? ("ADMIN" as const) : ("MEMBER" as const),
        joinedAt: t0,
      })),
      mutedBy,
    });
    return id;
  };

  // A channel of a Cercle: its first member owns it, the second moderates.
  const channel = async (members: string[]) => {
    const [cercleId, id] = [
      new ObjectId().toHexString(),
      new ObjectId().toHexString(),
    ];
    const owner = members[0] as string;
    const roles = ["OWNER", "MODERATOR"] as const;
    await appMongo.as(owner).db.cercles.create({
      _id: cercleId,
      name: "Club",
      ownerId: owner,
      members: members.map((memberId, i) => ({
        memberId,
        role: roles[i] ?? ("MEMBER" as const),
        joinedAt: t0,
      })),
    });
    await appMongo.as(owner).db.cercleChannels.create({
      _id: id,
      cercleId,
      name: "general",
    });
    return { cercleId, id };
  };

  const cleanUp = async () => {
    await work.settled();
    await appMongo.db.callRooms.raw.deleteMany({
      startedBy: { $in: made },
    });
    await appMongo.db.groups.raw.deleteMany({
      "members.memberId": { $in: made },
    });
    await appMongo.db.cercles.raw.deleteMany({ ownerId: { $in: made } });
  };

  return {
    events,
    ports,
    summarised,
    as,
    at,
    member,
    group,
    channel,
    sweep,
    heard,
    work,
    notices,
    withdrawn,
    minted,
    closed,
    stopped,
    flags,
    cleanUp,
  };
}

export const codeOf = (promise: Promise<unknown>) =>
  promise.then(
    () => "none",
    (error) => (error as { extensions: { code: string } }).extensions.code,
  );
