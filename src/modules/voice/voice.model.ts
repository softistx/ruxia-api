import { defineCollection, id, type ReadDocumentOf } from "@softistx/mongo";
import { z } from "zod";
import { accountId, actors } from "../../shared/actors";

// A clip a member recorded and uploaded to be transcribed (docs/spec.md, section
// 4.13): `key` is its media key (a UUID), read at `/media/voice-clips/<key>` by
// its owner alone. `transcribe` reads it once and removes it, file and record;
// one that is never transcribed is swept after an hour, by the member's next
// upload or the daily purge.
export const voiceClips = defineCollection({
  name: "voiceClips",
  schema: z.object({
    _id: id(),
    key: z.uuid(),
    ownerId: accountId,
    mime: z.string().min(1).max(100),
    bytes: z.number().int().min(0),
    // Set while a `transcribe` holds the clip (see `VoiceClips.read`).
    claimedAt: z.date().optional(),
    // Set when a direct message adopted the clip: both members of that
    // conversation may play it, and no sweep or quota touches it.
    directConversationId: z.string().optional(),
  }),
  timestamps: true,
  actors,
  indexes: [
    { key: { key: 1 }, name: "voice_clips_key", unique: true },
    { key: { ownerId: 1, createdAt: 1 }, name: "voice_clips_owner" },
  ],
});

export type VoiceClipDocument = ReadDocumentOf<typeof voiceClips>;
