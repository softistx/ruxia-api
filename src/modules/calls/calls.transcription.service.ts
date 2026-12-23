import type { Viewer } from "../../auth/viewer";
import type { AppMongo } from "../../config/db";
import type { CallStartLimit } from "../../limits/ports";
import type { Background } from "../../shared/background";
import { languageOf } from "../social/ai-assist.rules";
import type { DirectEvents } from "../social/direct.events";
import { type WavixPorts, WavixUnavailable } from "../voice/voice.wavix";
import {
  callEnded,
  callNotActive,
  callRemoved,
  invalidLanguage,
  limitedTranscription,
  notInCall,
  transcriptionUnavailable,
} from "./calls.errors";
import type { CallDocument } from "./calls.model";
import type { CallRoomDocument } from "./calls.rooms.model";
import type { CallRoomsService } from "./calls.rooms.service";
import { publishRoom } from "./calls.rooms.utils";
import { roomOf } from "./calls.rules";
import type { CallsService } from "./calls.service";
import {
  stopTranscriber,
  TRANSCRIBER_TIMEOUT_MS,
  transcriptionUnset,
} from "./calls.transcription.utils";
import { publishCall } from "./calls.utils";

export type CallTranscriptionPorts = {
  mongo: Pick<AppMongo, "db">;
  wavix: WavixPorts;
  events: DirectEvents;
  background: Pick<Background, "run">;
  // Counts a transcription start against the member's limit (throws `Throttled`).
  limit: (viewerId: string) => CallStartLimit;
  now: () => Date;
  calls: Pick<CallsService, "find">;
  rooms: Pick<CallRoomsService, "find">;
};

// What the two kinds of call differ by, for one of them.
type Target = {
  relayRoom: string;
  // Records who transcribes, when nobody does yet.
  claim(by: string, at: Date): Promise<boolean>;
  // Keeps the agent's session id, or undoes the claim, while it still holds.
  keep(by: string, at: Date, sessionId: string): Promise<boolean>;
  undo(by: string, at: Date): Promise<unknown>;
  // Turns it off; answers the agent's session id, or null when it was off.
  release(): Promise<{ sessionId: string | null } | null>;
  announce(by: string): Promise<unknown>;
};

// Turns the transcription of a call or group call on and off (any party or
// participant may), and keeps which captions the viewer reads.
export class CallTranscriptionService {
  constructor(
    private readonly ports: CallTranscriptionPorts,
    private readonly viewer: Viewer | null,
  ) {}

  private get me() {
    if (!this.viewer) throw new Error("calls: needs a viewer");
    return this.viewer.id;
  }

  async start(callId: string): Promise<CallDocument> {
    const call = await this.ports.calls.find(callId);
    if (call.state === "RINGING") throw callNotActive();
    if (call.state !== "ACTIVE") throw callEnded();
    if (!call.transcriptionBy) await this.begin(this.callTarget(call));
    return this.ports.calls.find(callId);
  }

  async stop(callId: string): Promise<CallDocument> {
    const call = await this.ports.calls.find(callId);
    await this.finish(this.callTarget(call));
    return this.ports.calls.find(callId);
  }

  async startRoom(roomId: string): Promise<CallRoomDocument> {
    const room = await this.participating(roomId);
    if (!room.transcriptionBy) await this.begin(this.roomTarget(room));
    return this.ports.rooms.find(roomId);
  }

  async stopRoom(roomId: string): Promise<CallRoomDocument> {
    const room = await this.participating(roomId);
    await this.finish(this.roomTarget(room));
    return this.ports.rooms.find(roomId);
  }

  // The language the viewer reads this call's captions in; null turns them off.
  async setCaptions(
    callId: string,
    language: string | null,
  ): Promise<CallDocument> {
    const call = await this.ports.calls.find(callId);
    await this.ports.mongo.db.calls.raw.updateOne(
      { _id: call._id },
      this.captionsUpdate(language),
    );
    return this.ports.calls.find(callId);
  }

  async setRoomCaptions(
    roomId: string,
    language: string | null,
  ): Promise<CallRoomDocument> {
    const room = await this.ports.rooms.find(roomId);
    await this.ports.mongo.db.callRooms.raw.updateOne(
      { _id: room._id },
      this.captionsUpdate(language),
    );
    return this.ports.rooms.find(roomId);
  }

  private captionsUpdate(language: string | null) {
    const key = `captions.${this.me}`;
    if (language === null) return { $unset: { [key]: "" as const } };
    const tag = languageOf(language);
    if (tag === null) throw invalidLanguage();
    return { $set: { [key]: tag } };
  }

  // The room, open, with the viewer in it.
  private async participating(roomId: string) {
    const room = await this.ports.rooms.find(roomId);
    if (room.state === "ENDED") throw callEnded();
    if (room.removedIds.includes(this.me)) throw callRemoved();
    if (!room.present.includes(this.me)) throw notInCall();
    return room;
  }

  // Claims first, so that two starts run one agent; the claim is undone when
  // the agent cannot start.
  private async begin(target: Target) {
    const me = this.me;
    await limitedTranscription(this.ports.limit(me));
    const at = this.ports.now();
    if (!(await target.claim(me, at))) return;
    let sessionId: string;
    try {
      sessionId = await this.startAgent(target.relayRoom);
    } catch (error) {
      await target.undo(me, at);
      if (error instanceof WavixUnavailable) throw transcriptionUnavailable();
      throw error;
    }
    // Stopped, or the call ended, while the agent was joining.
    if (!(await target.keep(me, at, sessionId))) {
      await stopTranscriber(this.ports.wavix.transcriber, sessionId);
      return;
    }
    await target.announce(me);
  }

  private async finish(target: Target) {
    const released = await target.release();
    if (!released) return;
    this.ports.background.run("transcription stop", () =>
      stopTranscriber(this.ports.wavix.transcriber, released.sessionId),
    );
    await target.announce(this.me);
  }

  // The agent listens to everyone and publishes nothing.
  private async startAgent(room: string) {
    const { wavix } = this.ports;
    const token = await wavix.minter.mint({
      sub: "agent",
      room,
      pubs: [],
      subs: ["*"],
    });
    const started = await wavix.transcriber.start(
      {
        token,
        relay: wavix.relayUrl(room),
        room,
        listen: "all",
        language: "auto",
      },
      AbortSignal.timeout(TRANSCRIBER_TIMEOUT_MS),
    );
    return started.id;
  }

  private callTarget(call: CallDocument): Target {
    const { raw } = this.ports.mongo.db.calls;
    const live = { _id: call._id, state: "ACTIVE" as const };
    const mine = (by: string, at: Date) => ({
      ...live,
      transcriptionBy: by,
      transcribingSince: at,
    });
    return {
      relayRoom: roomOf(String(call._id)),
      claim: async (by, at) =>
        (
          await raw.updateOne(
            { ...live, transcriptionBy: null },
            {
              $set: {
                transcriptionBy: by,
                transcribingSince: at,
                updatedAt: at,
              },
            },
          )
        ).modifiedCount > 0,
      keep: async (by, at, sessionId) =>
        (
          await raw.updateOne(mine(by, at), {
            $set: { transcriberSessionId: sessionId },
          })
        ).modifiedCount > 0,
      undo: (by, at) =>
        raw.updateOne(mine(by, at), { $unset: transcriptionUnset }),
      release: async () => {
        const before = await raw.findOneAndUpdate(
          { _id: call._id, transcriptionBy: { $ne: null } },
          {
            $set: { updatedAt: this.ports.now() },
            $unset: transcriptionUnset,
          },
          { returnDocument: "before" },
        );
        if (!before) return null;
        return { sessionId: before.transcriberSessionId ?? null };
      },
      announce: (by) => publishCall(this.ports, call, "transcription", by),
    };
  }

  private roomTarget(room: CallRoomDocument): Target {
    const { raw } = this.ports.mongo.db.callRooms;
    const live = { _id: room._id, state: "OPEN" as const };
    const mine = (by: string, at: Date) => ({
      ...live,
      transcriptionBy: by,
      transcribingSince: at,
    });
    return {
      relayRoom: `r-${String(room._id)}`,
      claim: async (by, at) =>
        (
          await raw.updateOne(
            { ...live, present: by, transcriptionBy: null },
            {
              $set: {
                transcriptionBy: by,
                transcribingSince: at,
                updatedAt: at,
              },
            },
          )
        ).modifiedCount > 0,
      keep: async (by, at, sessionId) =>
        (
          await raw.updateOne(mine(by, at), {
            $set: { transcriberSessionId: sessionId },
          })
        ).modifiedCount > 0,
      undo: (by, at) =>
        raw.updateOne(mine(by, at), { $unset: transcriptionUnset }),
      release: async () => {
        const before = await raw.findOneAndUpdate(
          { _id: room._id, transcriptionBy: { $ne: null } },
          {
            $set: { updatedAt: this.ports.now() },
            $unset: transcriptionUnset,
          },
          { returnDocument: "before" },
        );
        if (!before) return null;
        return { sessionId: before.transcriberSessionId ?? null };
      },
      announce: (by) => publishRoom(this.ports, room, "transcription", by),
    };
  }
}
