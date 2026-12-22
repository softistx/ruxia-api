import type { Ticker } from "../models";
import type { CallRoomDocument } from "./calls.rooms.model";
import { roomExpired, STALE_SECONDS, staleOf } from "./calls.rooms.rules";
import {
  closeSession,
  endRoom,
  publishRoom,
  type RoomPorts,
  takeOut,
} from "./calls.rooms.utils";

export interface CallRoomsSweepPorts extends RoomPorts {
  ticker: Ticker;
  intervalMs: number;
  log: (message: string) => void;
}

// Every few seconds: drops the participants of the open rooms not heard from in
// 90 seconds, ends the empty rooms and those past the relay's longest session.
// Started from src/server.ts only, never in tests, which call `tick`
// themselves. A system job: it reads across members, ids only.
export class CallRoomsSweep {
  private stopTicking: (() => void) | undefined;
  private running = false;

  constructor(private readonly ports: CallRoomsSweepPorts) {}

  start() {
    if (this.stopTicking) return;
    this.stopTicking = this.ports.ticker(this.ports.intervalMs, () => {
      void this.tick();
    });
  }

  stop() {
    this.stopTicking?.();
    this.stopTicking = undefined;
  }

  // One sweep, skipped while the previous one runs. It never throws. Returns
  // how many rooms it ended.
  async tick(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    let ended = 0;
    try {
      const open = await this.ports.mongo.db.callRooms.findMany({
        filter: { state: "OPEN" },
      });
      for (const room of open) if (await this.sweep(room)) ended += 1;
    } catch (error) {
      this.ports.log(
        `call rooms sweep failed: ${error instanceof Error ? error.message : "unknown error"}`,
      );
    } finally {
      this.running = false;
    }
    return ended;
  }

  private async sweep(room: CallRoomDocument): Promise<boolean> {
    const now = this.ports.now();
    if (roomExpired(room.createdAt, now)) {
      return (await endRoom(this.ports, room, "EXPIRED", null)) !== null;
    }
    const before = new Date(now.getTime() - STALE_SECONDS * 1000);
    for (const memberId of staleOf(room, now)) {
      if (!(await takeOut(this.ports, room, memberId, before))) continue;
      await closeSession(this.ports, String(room._id), memberId);
      await publishRoom(this.ports, room, "left", memberId);
    }
    return (await endRoom(this.ports, room, "EMPTY", null)) !== null;
  }
}
