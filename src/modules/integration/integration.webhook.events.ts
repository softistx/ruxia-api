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

export const callJoinedEvent = (
  call: Scope,
  person: { iss: string; sub: string },
): WebhookEventInput => ({
  appId: call.appId,
  type: "call.joined",
  namespace: call.namespace,
  data: {
    callId: String(call._id),
    ref: call.ref,
    iss: person.iss,
    sub: person.sub,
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
