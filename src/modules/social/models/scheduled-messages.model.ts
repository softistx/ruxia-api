import { defineCollection, id, type ReadDocumentOf } from "@softistx/mongo";
import { z } from "zod";
import { accountId, actors } from "../../../shared/actors";
import { scheduleStatuses, scheduleTargets } from "../schedule.rules";

// A text message a member scheduled: sent by the background worker at `sendAt`
// to a direct conversation, a group or a channel (`targetId`), as the member.
// The text is sealed at rest (`directSealer`, this row's id as context). A sent
// one keeps the id of its message; a failed one the code of its refusal.
export const scheduledMessages = defineCollection({
  name: "scheduledMessages",
  schema: z.object({
    _id: id(),
    senderId: accountId,
    target: z.enum(scheduleTargets),
    targetId: z.string().min(1).max(80),
    body: z.string(),
    replyToId: z.string().max(40).nullable().default(null),
    sendAt: z.date(),
    status: z.enum(scheduleStatuses).default("PENDING"),
    sentMessageId: z.string().max(40).nullable().default(null),
    failure: z.string().max(80).nullable().default(null),
  }),
  timestamps: true,
  actors,
  indexes: [
    { key: { status: 1, sendAt: 1 }, name: "scheduled_due" },
    { key: { senderId: 1, status: 1, sendAt: 1 }, name: "scheduled_sender" },
  ],
});

export type ScheduledMessageDocument = ReadDocumentOf<typeof scheduledMessages>;
