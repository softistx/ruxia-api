import { defineCollection, type ReadDocumentOf } from "@softistx/mongo";
import { z } from "zod";
import { accountId, actors } from "../../shared/actors";

export const memberLocales = ["fr", "en"] as const;
export type MemberLocale = (typeof memberLocales)[number];

// A member's own settings (docs/spec.md, section 4.16). The language is the
// document's `locale`, which janus's account mirrors for the mails.
export const memberSettings = z.object({
  pushPreviews: z.boolean().default(true),
  voiceAutoPlay: z.boolean().default(false),
  // The persona a new conversation starts with; null until chosen. The
  // personas land in a later slice, so no reference is checked yet.
  defaultPersonaId: z.string().max(64).nullable().default(null),
  rememberWithoutAsking: z.boolean().default(false),
});

// A person with an account on this ruxia. `_id` is the janus account's id (a
// UUIDv7), so a member and its account are one; the role is NOT stored here,
// janus's relations hold it (src/auth/roles.ts). `disabledAt` mirrors
// janus's `active: false`. Never deleted: a disabled member keeps its data.
export const members = defineCollection({
  name: "members",
  schema: z.object({
    _id: accountId,
    name: z.string().trim().min(1).max(200),
    email: z.string().max(320),
    locale: z.enum(memberLocales).default("fr"),
    avatarKey: z.string().max(500).nullable().default(null),
    // The profile Clavix keeps (src/config/clavix-webhooks.ts keeps it
    // current): `name` follows it; `picture` is its absolute URL, read by this
    // server only and shown through the UI's own /media route.
    givenName: z.string().max(200).nullable().default(null),
    familyName: z.string().max(200).nullable().default(null),
    picture: z.string().max(2000).nullable().default(null),
    disabledAt: z.date().nullable().default(null),
    // When the member confirmed being 18 or older (once, never cleared): what
    // opening a mature persona needs.
    adultConfirmedAt: z.date().nullable().default(null),
    // The id the account had in janus, kept by the move to Clavix's `sub`
    // (2026-12-20-clavix-subs) until the cut-over is confirmed; null when the
    // id did not change.
    janusId: z.string().max(64).nullable().default(null),
    // Set on the old document of a re-keyed member (its `_id` is the old id,
    // this is the new one): kept for the rollback and left out of every read.
    movedTo: accountId.optional(),
    settings: memberSettings.default(() => memberSettings.parse({})),
  }),
  timestamps: true,
  optimisticLock: true,
  actors,
  indexes: [
    { key: { email: 1 }, unique: true, name: "members_email_unique" },
    { key: { createdAt: 1, _id: 1 }, name: "members_created" },
  ],
});

export type MemberDocument = ReadDocumentOf<typeof members>;
