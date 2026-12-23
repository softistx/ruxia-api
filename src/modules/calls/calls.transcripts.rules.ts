import { transcriptSegmentProblem } from "@softistx/wavix-server";
import { z } from "zod";
import { languageOf } from "../social/ai-assist.rules";

export const TRANSCRIPT_TEXT_MAX = 1000;
// How many sentences one call keeps; the rest are dropped.
export const TRANSCRIPT_SEGMENTS_MAX = 6000;
// How long a sentence waits for its call's summary message before it is
// dropped.
export const TRANSCRIPT_ORPHAN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

// What the transcribing agent posts for one sentence.
const segmentSchema = z.object({
  session: z.string().min(1).max(200),
  room: z.string().min(1).max(100),
  speaker: z.string().min(1).max(100),
  segment: z.number().int().nonnegative().transform(String),
  // The agent sends what the session asked for: `auto` is kept as `und`
  // (BCP 47, undetermined).
  language: z
    .string()
    .max(12)
    .transform((value, ctx) => {
      const tag = value === "auto" ? "und" : languageOf(value);
      if (tag !== null) return tag;
      ctx.addIssue({ code: "custom", message: "language" });
      return z.NEVER;
    }),
  text: z.string().trim().min(1).max(TRANSCRIPT_TEXT_MAX),
  startMs: z.number().int().nonnegative(),
  endMs: z.number().int().nonnegative(),
});

export type TranscriptSegment = z.infer<typeof segmentSchema>;

// A new sentence of a call's transcript, as its assistant hears it.
export type HeardLine = {
  callId: string;
  callType: "CALL" | "ROOM";
  conversationId: string;
  speakerId: string;
  // The kept sentence's id.
  lineId: string;
  text: string;
};

// The sentence, or null when the body is not one: the agent's wire shape
// first, then the bounds kept here.
export function segmentOf(body: unknown): TranscriptSegment | null {
  if (transcriptSegmentProblem(body) !== null) return null;
  const parsed = segmentSchema.safeParse(body);
  if (!parsed.success || parsed.data.endMs < parsed.data.startMs) return null;
  return parsed.data;
}

// The call (`c-<id>`) or group call (`r-<id>`) a relay room is for, or null.
export function transcriptRoomOf(room: string) {
  const match = /^([cr])-([0-9a-f]{24})$/.exec(room);
  if (!match?.[2]) return null;
  return {
    callType: match[1] === "c" ? ("CALL" as const) : ("ROOM" as const),
    id: match[2],
  };
}

// The account behind a relay participant (`u-<id>`), or null.
export function speakerIdOf(speaker: string): string | null {
  return /^u-(?!.*-screen$)([^\s.$]+)$/.exec(speaker)?.[1] ?? null;
}

// Who among the participants reads captions.
export function captionReaders(
  participants: readonly string[],
  captions: Record<string, string> | null | undefined,
): string[] {
  return participants.filter((id) => captions?.[id] !== undefined);
}
