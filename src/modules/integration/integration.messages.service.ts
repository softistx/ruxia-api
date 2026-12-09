import {
  ConflictError,
  InvalidCursorError,
  isObjectIdString,
} from "@softistx/mongo";
import type { AppMongo } from "../../config/db";
import { cursorScopeOf, toConnection } from "../../shared/pagination";
import { participantKey } from "./integration.calls.rules";
import {
  conversationClosed,
  conversationNotFound,
  invalidConversationParticipants,
  invalidCursor,
  invalidMessage,
  messageNotFound,
  notConversationParticipant,
  participantNotFound,
} from "./integration.errors";
import type {
  IntegrationConversationDocument,
  IntegrationMessageDocument,
} from "./integration.messages.model";
import {
  cleanText,
  MAX_CONVERSATION_PARTICIPANTS,
  normalConversationParticipants,
  type ParticipantInput,
  participantOf,
  storedParticipant,
} from "./integration.messages.rules";
import type { IntegrationViewer } from "./integration.service";
import { recordScope } from "./integration.utils";
import { messagePostedEvent } from "./integration.webhook.events";
import type { WebhookEvents } from "./integration.webhook.publisher";

export type CreateConversationInput = {
  namespace: string;
  ref: string;
  participants: ParticipantInput[];
};

export type PostMessageInput = {
  conversationId: string;
  sender: { iss: string; sub: string };
  text: string;
  clientId: string;
};

// A participant as the app reads them: with how many messages of the others
// they have not read yet.
export type ConversationParticipantView = {
  iss: string;
  sub: string;
  displayName: string;
  role: string;
  unreadCount: number;
  lastReadAt: Date | null;
};

type Ports = {
  mongo: Pick<AppMongo, "db">;
  // Tells the consumer (`message.posted`), after the message is written.
  events: WebhookEvents;
  now: () => Date;
};

const isDuplicate = (error: unknown) =>
  error instanceof ConflictError ||
  (error as { code?: unknown } | null)?.code === 11000;

// The conversations of a consumer app's users, for one request: the app's own
// (`appId` from the key, never from the request), within its namespaces. Text
// only: no attachment, no push to the consumer.
export class IntegrationMessagesService {
  constructor(private readonly ports: Ports) {}

  private get conversations() {
    return this.ports.mongo.db.integrationConversations;
  }

  private get messages() {
    return this.ports.mongo.db.integrationMessages;
  }

  // Makes a conversation, or answers the one the app already made under this
  // `ref` and not deleted (idempotent, whatever its state). 400
  // `invalid-conversation-participants`.
  async create(
    viewer: IntegrationViewer,
    input: CreateConversationInput,
  ): Promise<IntegrationConversationDocument> {
    const scope = recordScope(viewer, input.namespace);
    const participants = normalConversationParticipants(input.participants);
    if (!participants) throw invalidConversationParticipants();
    const live = { ...scope, ref: input.ref, deletedAt: null };
    const existing = await this.conversations.findFirst(live);
    if (existing) return existing;
    const now = this.ports.now();
    try {
      return await this.conversations.create({
        ...scope,
        ref: input.ref,
        state: "OPEN",
        participants,
        lastSeq: 0,
        lastMessageAt: null,
        activeAt: now,
        closedAt: null,
        deletedAt: null,
      });
    } catch (error) {
      if (!isDuplicate(error)) throw error;
      const raced = await this.conversations.findFirst(live);
      if (!raced) throw error;
      return raced;
    }
  }

  // The app's own conversation; any other id (another app's, a deleted one's,
  // a malformed one) is 404.
  async find(
    viewer: IntegrationViewer,
    conversationId: string,
  ): Promise<IntegrationConversationDocument> {
    if (!isObjectIdString(conversationId)) throw conversationNotFound();
    const found = await this.conversations.findFirst({
      _id: conversationId,
      appId: viewer.appId,
      deletedAt: null,
    });
    if (!found) throw conversationNotFound();
    return found;
  }

  // The app's conversations of a namespace, newest first, optionally of one
  // `ref` or of one participant.
  async list(
    viewer: IntegrationViewer,
    args: {
      namespace: string;
      ref?: string | null;
      participant?: { iss: string; sub: string } | null;
      first?: number | null;
      after?: string | null;
    },
  ) {
    const scope = recordScope(viewer, args.namespace);
    const key = args.participant
      ? participantKey(args.participant.iss, args.participant.sub)
      : null;
    const filter = {
      ...scope,
      deletedAt: null,
      ...(args.ref ? { ref: args.ref } : {}),
      ...(key ? { "participants.key": key } : {}),
    };
    try {
      const [page, total] = await Promise.all([
        this.conversations.paginateByCursor({
          filter,
          orderBy: "createdAt",
          direction: "desc",
          limit: args.first ?? 20,
          after: args.after,
          scope: cursorScopeOf("integrationConversations", [
            viewer.appId,
            args.namespace,
            args.ref ?? null,
            key,
          ]),
        }),
        this.conversations.count(filter),
      ]);
      return toConnection(args.after, page, total);
    } catch (error) {
      if (error instanceof InvalidCursorError) throw invalidCursor();
      throw error;
    }
  }

  // Adds people to a conversation; someone already in it is left as they are
  // (idempotent). 400 `invalid-conversation-participants` when a name or role
  // is blank or the conversation would pass 50 people.
  async addParticipants(
    viewer: IntegrationViewer,
    conversationId: string,
    input: readonly ParticipantInput[],
  ): Promise<IntegrationConversationDocument> {
    const conversation = await this.find(viewer, conversationId);
    const stored = input.map(storedParticipant);
    if (
      stored.length === 0 ||
      stored.length > MAX_CONVERSATION_PARTICIPANTS ||
      stored.some((p) => p === null)
    ) {
      throw invalidConversationParticipants();
    }
    const fresh = new Map<string, NonNullable<(typeof stored)[number]>>();
    for (const person of stored) {
      if (person && !participantOf(conversation, person.key)) {
        fresh.set(person.key, person);
      }
    }
    for (const person of fresh.values()) {
      const added = await this.conversations.raw.updateOne(
        {
          _id: conversation._id,
          deletedAt: null,
          "participants.key": { $ne: person.key },
          [`participants.${MAX_CONVERSATION_PARTICIPANTS - 1}`]: {
            $exists: false,
          },
        },
        {
          $push: { participants: person },
          $set: { updatedAt: this.ports.now() },
        },
      );
      if (added.matchedCount === 0) {
        const again = await this.find(viewer, conversationId);
        if (!participantOf(again, person.key)) {
          throw invalidConversationParticipants();
        }
      }
    }
    return this.find(viewer, conversationId);
  }

  // Removes one person; their messages stay as they wrote them. 404
  // `participant-not-found`; 400 `invalid-conversation-participants` for the
  // last one.
  async removeParticipant(
    viewer: IntegrationViewer,
    conversationId: string,
    who: { iss: string; sub: string },
  ): Promise<IntegrationConversationDocument> {
    const conversation = await this.find(viewer, conversationId);
    const key = participantKey(who.iss, who.sub);
    if (!participantOf(conversation, key)) throw participantNotFound();
    const removed = await this.conversations.raw.updateOne(
      {
        _id: conversation._id,
        deletedAt: null,
        "participants.key": key,
        "participants.1": { $exists: true },
      },
      {
        $pull: { participants: { key } },
        $set: { updatedAt: this.ports.now() },
      },
    );
    if (removed.matchedCount === 0) throw invalidConversationParticipants();
    return this.find(viewer, conversationId);
  }

  // Posts a message of a listed participant. The same `clientId` of the same
  // sender answers the message already posted. 403
  // `not-conversation-participant`, 409 `conversation-closed`, 400
  // `invalid-message` (nothing but blanks).
  async post(
    viewer: IntegrationViewer,
    input: PostMessageInput,
  ): Promise<IntegrationMessageDocument> {
    const conversation = await this.find(viewer, input.conversationId);
    const key = participantKey(input.sender.iss, input.sender.sub);
    const person = participantOf(conversation, key);
    if (!person) throw notConversationParticipant();
    const text = cleanText(input.text);
    if (text === null) throw invalidMessage();
    const conversationId = String(conversation._id);
    const sameClient = {
      conversationId,
      "sender.key": key,
      clientId: input.clientId,
    };
    const retried = await this.messages.findFirst(sameClient);
    if (retried) return retried;
    if (conversation.state !== "OPEN") throw conversationClosed();
    const now = this.ports.now();
    const bumped = await this.conversations.raw.findOneAndUpdate(
      { _id: conversation._id, deletedAt: null, state: "OPEN" },
      {
        $inc: { lastSeq: 1 },
        $set: { lastMessageAt: now, activeAt: now, updatedAt: now },
      },
      { returnDocument: "after" },
    );
    if (!bumped) {
      // Closed or deleted since it was read.
      const again = await this.find(viewer, input.conversationId);
      if (again.state !== "OPEN") throw conversationClosed();
      throw conversationNotFound();
    }
    let created: IntegrationMessageDocument;
    try {
      created = await this.messages.create({
        appId: viewer.appId,
        conversationId,
        seq: bumped.lastSeq,
        sender: {
          key,
          iss: person.iss,
          sub: person.sub,
          displayName: person.displayName,
        },
        text,
        clientId: input.clientId,
        deletedAt: null,
      });
    } catch (error) {
      if (!isDuplicate(error)) throw error;
      const raced = await this.messages.findFirst(sameClient);
      if (!raced) throw error;
      return raced;
    }
    // Only a new message is told, never a retry that answered the old one.
    await this.ports.events.publish(
      messagePostedEvent(conversation, created, person),
    );
    return created;
  }

  // The messages of a conversation in time order, oldest first.
  async thread(
    viewer: IntegrationViewer,
    conversationId: string,
    args: { first?: number | null; after?: string | null },
  ) {
    const conversation = await this.find(viewer, conversationId);
    const filter = {
      conversationId: String(conversation._id),
      deletedAt: null,
    };
    try {
      const [page, total] = await Promise.all([
        this.messages.paginateByCursor({
          filter,
          orderBy: "seq",
          direction: "asc",
          limit: args.first ?? 50,
          after: args.after,
          scope: cursorScopeOf("integrationMessages", [
            viewer.appId,
            filter.conversationId,
          ]),
        }),
        this.messages.count(filter),
      ]);
      return toConnection(args.after, page, total);
    } catch (error) {
      if (error instanceof InvalidCursorError) throw invalidCursor();
      throw error;
    }
  }

  // Marks every message up to `upTo` (a message id of the conversation) as
  // read by a participant. It only moves forward. 403
  // `not-conversation-participant`, 404 `message-not-found`.
  async markRead(
    viewer: IntegrationViewer,
    conversationId: string,
    who: { iss: string; sub: string },
    upTo: string,
  ): Promise<IntegrationConversationDocument> {
    const conversation = await this.find(viewer, conversationId);
    const key = participantKey(who.iss, who.sub);
    if (!participantOf(conversation, key)) throw notConversationParticipant();
    if (!isObjectIdString(upTo)) throw messageNotFound();
    const message = await this.messages.findFirst({
      _id: upTo,
      conversationId: String(conversation._id),
      deletedAt: null,
    });
    if (!message) throw messageNotFound();
    const now = this.ports.now();
    await this.conversations.raw.updateOne(
      {
        _id: conversation._id,
        deletedAt: null,
        participants: { $elemMatch: { key, readSeq: { $lt: message.seq } } },
      },
      {
        $set: {
          "participants.$.readSeq": message.seq,
          "participants.$.readAt": now,
          updatedAt: now,
        },
      },
    );
    return this.find(viewer, conversationId);
  }

  // Closes a conversation: it refuses new messages and stays readable. An
  // already closed one is answered as it is.
  async close(
    viewer: IntegrationViewer,
    conversationId: string,
  ): Promise<IntegrationConversationDocument> {
    const conversation = await this.find(viewer, conversationId);
    if (conversation.state === "CLOSED") return conversation;
    const now = this.ports.now();
    await this.conversations.raw.updateOne(
      { _id: conversation._id, deletedAt: null, state: "OPEN" },
      { $set: { state: "CLOSED", closedAt: now, updatedAt: now } },
    );
    return this.find(viewer, conversationId);
  }

  // Deletes a conversation with its messages (soft: both vanish for the app at
  // once, and the purge removes them for good after a week). Answers its id.
  async delete(
    viewer: IntegrationViewer,
    conversationId: string,
  ): Promise<string> {
    const conversation = await this.find(viewer, conversationId);
    const now = this.ports.now();
    const done = await this.conversations.raw.updateOne(
      { _id: conversation._id, deletedAt: null },
      { $set: { deletedAt: now, updatedAt: now } },
    );
    if (done.matchedCount === 0) throw conversationNotFound();
    await this.messages.raw.updateMany(
      { conversationId: String(conversation._id), deletedAt: null },
      { $set: { deletedAt: now, updatedAt: now } },
    );
    return String(conversation._id);
  }

  // The people of a conversation with their unread counts: the messages of
  // the others after the last one they read.
  async participantsOf(
    conversation: IntegrationConversationDocument,
  ): Promise<ConversationParticipantView[]> {
    const conversationId = String(conversation._id);
    return Promise.all(
      conversation.participants.map(async (person) => ({
        iss: person.iss,
        sub: person.sub,
        displayName: person.displayName,
        role: person.role,
        lastReadAt: person.readAt,
        unreadCount: await this.messages.raw.countDocuments({
          conversationId,
          deletedAt: null,
          seq: { $gt: person.readSeq },
          "sender.key": { $ne: person.key },
        }),
      })),
    );
  }
}
