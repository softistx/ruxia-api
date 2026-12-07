import { eventStream } from "@softistx/alxia";
import { z } from "zod";

// The Wavix brain port (wavix architecture 7.3): what the voice agent POSTs
// for each turn of a spoken conversation. `room` is the conversation's id.
export const brainRequest = z.object({
  session: z.string().min(1).max(200),
  room: z.string().min(1).max(200),
  turn: z.number().int().min(0),
  language: z.string().max(35),
  text: z.string().max(4000),
  interrupted: z
    .object({
      turn: z.number().int().min(0),
      heardText: z.string().max(100_000),
    })
    .optional(),
});
export type BrainRequest = z.infer<typeof brainRequest>;

// The answer's events: the text as it is written, the end, or a failure (a
// code only).
export const brainEvents = eventStream({
  delta: z.object({ text: z.string() }),
  done: z.object({}),
  error: z.object({ code: z.string() }),
});
