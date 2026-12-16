import { z } from "zod";

// What a class call's live stream carries: who raised or lowered a hand, who
// holds the floor, who was muted, who joined or left the roster, and the end.
// The events name people by (`iss`, `sub`), as the consumer app does, and hold
// no token. Only `message`, a line of the call's chat, carries text.
export const callLiveEventSchema = z.object({
  type: z.enum([
    "hand",
    "floor",
    "mute",
    "roster",
    "presence",
    "message",
    "ended",
  ]),
  // The person concerned (`hand`, `floor`, `mute`, `roster`).
  iss: z.string().nullable().default(null),
  sub: z.string().nullable().default(null),
  // `hand`: raised or lowered. `floor`: given or taken back. `presence`:
  // connected or not.
  on: z.boolean().nullable().default(null),
  // `floor` and `mute`: the media concerned.
  media: z.array(z.enum(["AUDIO", "VIDEO", "SCREEN"])).default([]),
  // `roster`: what happened to the person.
  change: z.enum(["added", "removed"]).nullable().default(null),
  // `ended`: why the call is over. `presence`: why a session ended.
  reason: z
    .enum(["REQUESTED", "EXPIRED", "LEFT", "DROPPED", "CLOSED", "REMOVED"])
    .nullable()
    .default(null),
  // `message`: the chat line, its sender as they were named, and its text.
  id: z.string().nullable().default(null),
  from: z
    .object({ iss: z.string(), sub: z.string(), displayName: z.string() })
    .nullable()
    .default(null),
  text: z.string().nullable().default(null),
  at: z.string(),
});
export type CallLiveEvent = z.infer<typeof callLiveEventSchema>;
export type CallLiveEventInput = z.input<typeof callLiveEventSchema>;

// The live events of each call: published by the services, read by the open
// streams. The server's is over Redis (every API instance), a spec's in memory.
export interface CallLiveEvents {
  publish(callId: string, event: CallLiveEventInput): Promise<void>;
  subscribe(callId: string, signal: AbortSignal): AsyncGenerator<CallLiveEvent>;
}

// In this process only (`REDIS_URL` unset, specs).
export function localCallLiveEvents(): CallLiveEvents {
  const listeners = new Map<string, Set<(event: CallLiveEvent) => void>>();
  return {
    async publish(callId, event) {
      const parsed = callLiveEventSchema.parse(event);
      for (const listener of listeners.get(callId) ?? []) listener(parsed);
    },
    async *subscribe(callId, signal) {
      const queue: CallLiveEvent[] = [];
      let wake: (() => void) | undefined;
      const listener = (event: CallLiveEvent) => {
        queue.push(event);
        wake?.();
      };
      const set = listeners.get(callId) ?? new Set();
      listeners.set(callId, set);
      set.add(listener);
      const onAbort = () => wake?.();
      signal.addEventListener("abort", onAbort);
      try {
        while (!signal.aborted) {
          const next = queue.shift();
          if (next) yield next;
          else await new Promise<void>((resolve) => (wake = resolve));
        }
      } finally {
        signal.removeEventListener("abort", onAbort);
        set.delete(listener);
        if (set.size === 0) listeners.delete(callId);
      }
    },
  };
}
