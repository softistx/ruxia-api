import { defineCollection, id, type ReadDocumentOf } from "@softistx/mongo";
import { z } from "zod";
import { accountId, actors } from "../../shared/actors";
import {
  DEFAULT_CERCLE_QUOTA,
  DEFAULT_INVITATION_QUOTA,
  MAX_CERCLE_QUOTA,
  MAX_INVITATION_QUOTA,
  MAX_PURGE_DAYS,
  MIN_PURGE_DAYS,
  PURGE_DAYS,
} from "./admin.rules";

// The team's settings beyond the budget (docs/spec.md, section 4.15), one
// document with the id `team`: the model a persona starts with and how long a
// deleted conversation or project is kept before its purge. Created by the
// first `updateAdminSettings`; until then the service answers the defaults.
// The default monthly budget stays the budgets module's (`budgetSettings`).
export const adminSettings = defineCollection({
  name: "adminSettings",
  schema: z.object({
    _id: z.literal("team"),
    defaultModelId: z.string().max(100).nullable().default(null),
    // The model that writes persona drafts; null follows the first enabled
    // unfiltered local model.
    personaGeneratorModelId: z.string().max(100).nullable().default(null),
    // Whether members may make and open mature personas (on until an
    // administrator forbids them).
    allowMaturePersonas: z.boolean().default(true),
    purgeDelayDays: z
      .number()
      .int()
      .min(MIN_PURGE_DAYS)
      .max(MAX_PURGE_DAYS)
      .default(PURGE_DAYS),
    // How many people a member may invite by e-mail (pending or accepted).
    invitationQuota: z
      .number()
      .int()
      .min(0)
      .max(MAX_INVITATION_QUOTA)
      .default(DEFAULT_INVITATION_QUOTA),
    // How many Cercles a member may create.
    cercleQuota: z
      .number()
      .int()
      .min(0)
      .max(MAX_CERCLE_QUOTA)
      .default(DEFAULT_CERCLE_QUOTA),
  }),
  timestamps: true,
  actors,
});

// One administrator action: who, what, when. Append only: no resolver or
// service updates or deletes a row. `action` is the mutation's name, and
// `targetId` the id it acted on (null when it acts on none). Never a
// variable's value, so no secret and no content lands here.
export const auditLog = defineCollection({
  name: "auditLog",
  schema: z.object({
    _id: id(),
    actorId: accountId,
    action: z.string().min(1).max(100),
    targetId: z.string().max(100).nullable().default(null),
  }),
  timestamps: true,
  actors,
  indexes: [{ key: { createdAt: -1, _id: -1 }, name: "audit_log_recent" }],
});

export type AdminSettingsDocument = ReadDocumentOf<typeof adminSettings>;
export type AuditEntryDocument = ReadDocumentOf<typeof auditLog>;

// An entry as the log lists it: the document and the actor's name.
export type AuditEntryView = AuditEntryDocument & { actorName: string };
