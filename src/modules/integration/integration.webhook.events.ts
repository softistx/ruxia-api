import type { WebhookEventInput } from "./integration.webhook.publisher";

// The events the services tell. Ids and the consumer's own references only,
// never a message text or a name.

type Scope = { _id: unknown; appId: string; namespace: string; ref: string };

export const messagePostedEvent = (
  conversation: Scope,
  message: { _id: unknown; seq: number },
  sender: { iss: string; sub: string },
): WebhookEventInput => ({
  appId: conversation.appId,
  type: "message.posted",
  namespace: conversation.namespace,
  data: {
    conversationId: String(conversation._id),
    messageId: String(message._id),
    seq: message.seq,
    ref: conversation.ref,
    iss: sender.iss,
    sub: sender.sub,
  },
});

// `call.joined`: with the relay's events, one per relay session (`sessionId`,
// `at`); without them, a person's first join (a token minted), with neither.
export const callJoinedEvent = (
  call: Scope,
  person: { iss: string; sub: string },
  session?: { sessionId: string; at: Date },
): WebhookEventInput => ({
  appId: call.appId,
  type: "call.joined",
  namespace: call.namespace,
  data: {
    callId: String(call._id),
    ref: call.ref,
    iss: person.iss,
    sub: person.sub,
    ...(session && {
      sessionId: session.sessionId,
      at: session.at.toISOString(),
    }),
  },
});

// `call.left`: a relay session ended (`LEFT`, `DROPPED`, `CLOSED`), or the
// person was taken off the roster (`REMOVED`, `sessionId` of their open
// session when there was one).
export const callLeftEvent = (
  call: Scope,
  person: { iss: string; sub: string },
  left: {
    sessionId: string | null;
    at: Date;
    reason: "LEFT" | "DROPPED" | "CLOSED" | "REMOVED";
  },
): WebhookEventInput => ({
  appId: call.appId,
  type: "call.left",
  namespace: call.namespace,
  data: {
    callId: String(call._id),
    ref: call.ref,
    iss: person.iss,
    sub: person.sub,
    ...(left.sessionId !== null && { sessionId: left.sessionId }),
    at: left.at.toISOString(),
    reason: left.reason,
  },
});

export const callEndedEvent = (
  call: Scope,
  reason: "REQUESTED" | "EXPIRED",
): WebhookEventInput => ({
  appId: call.appId,
  type: "call.ended",
  namespace: call.namespace,
  data: { callId: String(call._id), ref: call.ref, reason },
});
