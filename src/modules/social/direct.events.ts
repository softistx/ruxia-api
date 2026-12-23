import { eventStream, responds, unchecked } from "@softistx/alxia";
import { z } from "zod";
import type { Base, Viewer } from "../../http/context";
import { clientHeader } from "../../http/csrf";
import { fail } from "../../shared/errors";
import type { PresenceService } from "./services/presence.service";

// What one member's live stream carries. The events hold ids and flags, never
// a message's text: the client reads the thread again to see what changed.
export const directEventSchema = z.object({
  type: z.enum([
    "message",
    "typing",
    "presence",
    "read",
    "delta",
    "group",
    "conversation",
    "call",
    "room",
    "caption",
  ]),
  conversationId: z.string().nullable().default(null),
  messageId: z.string().nullable().default(null),
  // For `message`: what happened to it.
  // For `call`: how the call moved.
  // For `room` (a group call): what happened in it.
  change: z
    .enum([
      "new",
      "edited",
      "deleted",
      "reaction",
      "pinned",
      "viewed",
      "poll",
      "ringing",
      "answered",
      "declined",
      "ended",
      "missed",
      "cancelled",
      "started",
      "joined",
      "left",
      "muted",
      "removed",
      "room-ended",
      "share",
      "transcription",
      "assistant",
    ])
    .nullable()
    .default(null),
  // `call`: the call concerned (both parties get the same event); `room`: the
  // group call, `memberId` being whom the change is about.
  callId: z.string().nullable().default(null),
  // For `typing`, `presence`, `read` and `call` (who acted): who.
  memberId: z.string().nullable().default(null),
  // `typing`: started or stopped; `presence`: online or not.
  on: z.boolean().nullable().default(null),
  at: z.string().nullable().default(null),
  // `delta`: the next piece of the answer an invited persona is writing in a
  // group, to the group's own members. `caption`: one transcribed sentence of
  // a call or group call (`memberId` speaks), sent only to the participants
  // who turned captions on. No other event carries text.
  segmentId: z.string().nullable().default(null),
  // `caption`: the language of `text`, and whether it was translated.
  language: z.string().nullable().default(null),
  translated: z.boolean().nullable().default(null),
  text: z.string().nullable().default(null),
  // `group`: what changed in the group.
  what: z
    .enum([
      "created",
      "updated",
      "members",
      "personas",
      "removed",
      "memory",
      "ephemeral",
    ])
    .nullable()
    .default(null),
});
export type DirectEvent = z.infer<typeof directEventSchema>;
export type DirectEventInput = z.input<typeof directEventSchema>;

// The events of each member: published by the services, read by the member's
// open streams. The server's is over Redis (every API instance), a spec's or a
// development one in memory.
export interface DirectEvents {
  publish(memberId: string, event: DirectEventInput): Promise<void>;
  subscribe(memberId: string, signal: AbortSignal): AsyncGenerator<DirectEvent>;
}

// In this process only (`REDIS_URL` unset, specs).
export function localDirectEvents(): DirectEvents {
  const listeners = new Map<string, Set<(event: DirectEvent) => void>>();
  return {
    async publish(memberId, event) {
      const parsed = directEventSchema.parse(event);
      for (const listener of listeners.get(memberId) ?? []) listener(parsed);
    },
    async *subscribe(memberId, signal) {
      const queue: DirectEvent[] = [];
      let wake: (() => void) | undefined;
      const listener = (event: DirectEvent) => {
        queue.push(event);
        wake?.();
      };
      const set = listeners.get(memberId) ?? new Set();
      listeners.set(memberId, set);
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
        if (set.size === 0) listeners.delete(memberId);
      }
    },
  };
}

// `GET /direct/events`: the one stream a signed-in member keeps open (beside
// `/graphql`, same client header and refusals as the run stream): the messages
// of their conversations, typing, presence and read receipts. It keeps the
// member's last-seen fresh while open. Refusals are the API's JSON:
// 403 `auth.errors.client-header-required`, 401 `auth.errors.unauthenticated`,
// 403 `auth.errors.forbidden` (a viewer with no role).
export function directEventsRoute(
  presenceOf: (
    viewer: Viewer,
    request: Request,
    ip: string | undefined,
  ) => {
    presence: PresenceService;
    events: DirectEvents;
  },
  touchMs: number,
) {
  return (app: Base) =>
    app.get(
      "/direct/events",
      responds({
        200: eventStream(directEventSchema),
        401: unchecked,
        403: unchecked,
      }),
      ({ request, viewer, ip, reply }) => {
        if (!request.headers.get(clientHeader)?.trim()) {
          return reply(403, {
            errors: [
              fail("auth.errors.client-header-required", {
                params: { header: clientHeader },
                status: 403,
              }).toJSON(),
            ],
          });
        }
        if (!viewer) {
          return reply(401, {
            errors: [
              fail("auth.errors.unauthenticated", { status: 401 }).toJSON(),
            ],
          });
        }
        if (viewer.role === null) {
          return reply(403, {
            errors: [fail("auth.errors.forbidden", { status: 403 }).toJSON()],
          });
        }
        const { presence, events } = presenceOf(viewer, request, ip);
        const me = viewer.id;
        const signal = request.signal;
        return reply(
          200,
          (async function* () {
            await presence.opened();
            const timer = setInterval(() => {
              presence.touch().catch(() => undefined);
            }, touchMs);
            try {
              yield* events.subscribe(me, signal);
            } finally {
              clearInterval(timer);
              await presence.closed().catch(() => undefined);
            }
          })(),
        );
      },
    );
}
