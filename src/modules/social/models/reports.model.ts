import { defineCollection, id, type ReadDocumentOf } from "@softistx/mongo";
import { z } from "zod";
import { accountId, actors } from "../../../shared/actors";
import {
  REPORT_NOTE_MAX,
  reportKinds,
  reportReasons,
  reportStatuses,
} from "../cercles.rules";

// A report of a message, a member or a Cercle. `targetId` is the message, the
// member or the Cercle; `subjectId` the member it concerns (the sender of a
// message, the reported member). A reported message keeps a snapshot, so the
// decision does not depend on what the sender does next: its text is sealed at
// rest (`directSealer`, the report's `_id` as context) and read only through
// the moderation queue. Nothing else of a conversation is ever copied.
export const reports = defineCollection({
  name: "reports",
  schema: z.object({
    _id: id(),
    kind: z.enum(reportKinds),
    reporterId: accountId,
    targetId: z.string().min(1).max(64),
    subjectId: accountId.nullable().default(null),
    cercleId: z.string().max(40).nullable().default(null),
    reason: z.enum(reportReasons),
    note: z.string().max(REPORT_NOTE_MAX).default(""),
    snapshot: z
      .object({
        conversationId: z.string().max(80),
        sentAt: z.date(),
        sealedText: z.string(),
        voice: z.boolean().default(false),
      })
      .nullable()
      .default(null),
    status: z.enum(reportStatuses).default("OPEN"),
    decidedBy: accountId.nullable().default(null),
    decidedAt: z.date().nullable().default(null),
    decisionNote: z.string().max(REPORT_NOTE_MAX).default(""),
  }),
  timestamps: true,
  actors,
  indexes: [
    { key: { status: 1, _id: -1 }, name: "reports_queue" },
    { key: { reporterId: 1, targetId: 1, status: 1 }, name: "reports_dedupe" },
  ],
});

export type ReportDocument = ReadDocumentOf<typeof reports>;
