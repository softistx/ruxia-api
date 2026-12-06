import { GraphQLError } from "graphql";
import { ObjectId } from "mongodb";
import type { Viewer } from "../../../auth/viewer";
import type { AppMongo } from "../../../config/db";
import { BODY_MAX } from "../direct.rules";
import type { ScheduledMessageDocument } from "../models";
import {
  SCHEDULED_MAX,
  type ScheduleTarget,
  sendTimeOk,
} from "../schedule.rules";
import { invalidSchedule, notFound, scheduleFull } from "../social.errors";
import type { DirectService } from "./direct.service";
import type { GroupMessagesService } from "./group-messages.service";
import type { GroupsService } from "./groups.service";

export type ScheduledView = {
  id: string;
  target: ScheduleTarget;
  targetId: string;
  body: string;
  sendAt: Date;
  status: ScheduledMessageDocument["status"];
  // The code of the refusal that stopped a send, when it failed.
  failure: string | null;
};

// The text messages the viewer scheduled, for one request: listed and
// cancellable until sent. The background worker delivers a due one with
// `deliver`, through a service bound to its sender, so every rule of a send
// (friends, blocks, membership, the conversation's timer) applies at the time.
export class ScheduledService {
  constructor(
    private readonly mongo: AppMongo,
    private readonly groups: GroupsService,
    private readonly direct: DirectService,
    private readonly groupMessages: GroupMessagesService,
    private readonly ports: {
      seal: (id: string, text: string) => string;
      unseal: (id: string, sealed: string) => string | null;
      now: () => Date;
    },
    private readonly viewer: Viewer | null,
  ) {}

  private get actor() {
    if (!this.viewer) throw new Error("social: an operation needs a viewer");
    return this.viewer.id;
  }

  private viewOf(row: ScheduledMessageDocument): ScheduledView {
    return {
      id: String(row._id),
      target: row.target,
      targetId: row.targetId,
      body: this.ports.unseal(String(row._id), row.body) ?? "",
      sendAt: row.sendAt,
      status: row.status,
      failure: row.failure,
    };
  }

  // The viewer's messages that wait, and those that failed, the next first.
  async list(): Promise<ScheduledView[]> {
    const found = await this.mongo.db.scheduledMessages.findMany({
      filter: {
        senderId: this.actor,
        status: { $in: ["PENDING", "FAILED"] },
      },
      sort: { status: -1, sendAt: 1 },
      limit: SCHEDULED_MAX * 2,
    });
    return found.map((row) => this.viewOf(row));
  }

  async schedule(input: {
    target: ScheduleTarget;
    targetId: string;
    body: string;
    replyToId?: string | null;
    sendAt: Date;
  }) {
    const body = input.body.trim();
    const me = this.actor;
    if (
      body === "" ||
      body.length > BODY_MAX ||
      !sendTimeOk(input.sendAt, this.ports.now())
    ) {
      throw invalidSchedule();
    }
    // The target must be one the viewer may write to now.
    if (input.target === "DIRECT") await this.direct.get(input.targetId);
    else await this.groups.require(input.targetId);
    const waiting = await this.mongo.db.scheduledMessages.count({
      senderId: me,
      status: "PENDING",
    });
    if (waiting >= SCHEDULED_MAX) throw scheduleFull();
    const _id = new ObjectId();
    const row = await this.mongo.as(me).db.scheduledMessages.create({
      _id,
      senderId: me,
      target: input.target,
      targetId: input.targetId,
      body: this.ports.seal(String(_id), body),
      replyToId: input.replyToId ?? null,
      sendAt: input.sendAt,
    });
    return this.viewOf(row);
  }

  // Cancels a message that has not been sent (a failed one is dismissed so).
  async cancel(id: string) {
    const oid =
      ObjectId.isValid(id) && id.length === 24 ? new ObjectId(id) : null;
    const done = oid
      ? await this.mongo.db.scheduledMessages.raw.findOneAndUpdate(
          {
            _id: oid,
            senderId: this.actor,
            status: { $in: ["PENDING", "FAILED"] },
          } as never,
          {
            $set: { status: "CANCELLED", updatedAt: this.ports.now() },
          } as never,
          { returnDocument: "after" },
        )
      : null;
    if (!done) throw notFound();
    return String(oid);
  }

  // Sends a due message as its sender (the viewer is the sender). The row is
  // claimed first, so two workers never send it twice; a refusal marks it
  // failed with its code.
  async deliver(row: ScheduledMessageDocument) {
    if (row.senderId !== this.actor) throw new Error("social: not the sender");
    const claimed = await this.mongo.db.scheduledMessages.raw.updateOne(
      { _id: row._id, status: "PENDING" } as never,
      { $set: { status: "SENT" } } as never,
    );
    if (claimed.modifiedCount === 0) return;
    const body = this.ports.unseal(String(row._id), row.body) ?? "";
    try {
      const sent =
        row.target === "DIRECT"
          ? await this.direct.send({
              conversationId: row.targetId,
              body,
              replyToId: row.replyToId,
            })
          : await this.groupMessages.send({
              groupId: row.targetId,
              body,
              replyToId: row.replyToId,
            });
      await this.mongo.db.scheduledMessages.raw.updateOne(
        { _id: row._id } as never,
        { $set: { sentMessageId: sent.id, body: "" } } as never,
      );
    } catch (error) {
      const code =
        error instanceof GraphQLError
          ? String(error.extensions["code"] ?? "error")
          : "error";
      await this.mongo.db.scheduledMessages.raw.updateOne(
        { _id: row._id } as never,
        { $set: { status: "FAILED", failure: code.slice(0, 80) } } as never,
      );
    }
  }
}
