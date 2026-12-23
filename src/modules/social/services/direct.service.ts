import { ObjectId } from "mongodb";
import type { Viewer } from "../../../auth/viewer";
import type { AppMongo } from "../../../config/db";
import type { DirectEventInput } from "../direct.events";
import type { DirectPorts } from "../direct.integrity";
import {
  BODY_MAX,
  defaultVisibility,
  isOnline,
  isReaction,
  MESSAGES_PAGE,
  PINS_MAX,
  seen,
} from "../direct.rules";
import {
  type DirectConversationView,
  type DirectMessagePage,
  type DirectMessageView,
  messageViewOf,
  replyPreviewOf,
} from "../direct.utils";
import {
  type EphemeralTimer,
  expiryOf,
  hasOpened,
  isLive,
  liveFilter,
} from "../ephemeral.rules";
import type {
  DirectConversationDocument,
  DirectMessageDocument,
} from "../models";
import {
  emptyMessage,
  invalidEmoji,
  messageNotFound,
  notEditable,
  notFound,
  notFriends,
  pinsFull,
  self,
  viewOnceGone,
  voiceUnavailable,
} from "../social.errors";
import { pairKey } from "../social.rules";
import type { SocialGraph } from "./graph.service";
import type { PresenceService } from "./presence.service";

const objectId = (id: string) =>
  ObjectId.isValid(id) && id.length === 24 ? new ObjectId(id) : null;

// Told of each message a member wrote in a 1:1.
export type AfterDirectSend = (
  conversation: DirectConversationDocument,
  message: DirectMessageDocument,
) => void;

// The viewer's one-to-one conversations with their friends, for one request:
// the resolver ran the member guard first. A conversation belongs to its two
// members; anyone else, and a pair where one blocked the other, gets
// `not-found`. Sending needs a friendship; the history stays readable after
// the friendship ends.
export class DirectService {
  constructor(
    private readonly mongo: AppMongo,
    private readonly graph: SocialGraph,
    private readonly presence: PresenceService,
    private readonly ports: DirectPorts,
    private readonly after: { run: AfterDirectSend },
    private readonly viewer: Viewer | null,
  ) {}

  private get actor() {
    if (!this.viewer) throw new Error("social: an operation needs a viewer");
    return this.viewer.id;
  }

  private async friends(a: string, b: string) {
    return this.mongo.db.friendships.exists({
      _id: pairKey(a, b),
      status: "ACCEPTED",
    });
  }

  // The conversation, when the viewer is one of its members and neither
  // blocked the other.
  private async conversation(id: string) {
    const found = await this.mongo.db.directConversations.findById(id);
    const me = this.actor;
    if (!found || !found.memberIds.includes(me)) throw notFound();
    const other = this.otherOf(found);
    if (await this.graph.blocked(me, other)) throw notFound();
    return { conv: found, other };
  }

  private otherOf(conv: Pick<DirectConversationDocument, "memberIds">) {
    return conv.memberIds.find((id) => id !== this.actor) ?? this.actor;
  }

  private async emit(
    members: readonly string[],
    event: DirectEventInput,
    except?: string,
  ) {
    for (const id of members) {
      if (id !== except) await this.ports.events.publish(id, event);
    }
  }

  // The conversation with a friend, made on the first call.
  async open(memberId: string): Promise<DirectConversationView> {
    const me = this.actor;
    if (memberId === me) throw self();
    await this.graph.requireProfile(me);
    if (
      (await this.graph.blocked(me, memberId)) ||
      !(await this.friends(me, memberId))
    ) {
      throw notFriends();
    }
    const id = pairKey(me, memberId);
    const existing = await this.mongo.db.directConversations.findById(id);
    if (!existing) {
      await this.mongo
        .as(me)
        .db.directConversations.upsert(
          { _id: id },
          { memberIds: [me, memberId].sort() },
        );
    }
    return this.view(id);
  }

  async get(id: string) {
    await this.conversation(id);
    return this.view(id);
  }

  private async view(id: string) {
    const [view] = await this.views([id]);
    if (!view) throw notFound();
    return view;
  }

  // The viewer's conversations, the latest activity first.
  async list(): Promise<DirectConversationView[]> {
    const me = this.actor;
    const found = await this.mongo.db.directConversations.findMany({
      filter: { memberIds: me },
      sort: { lastMessageAt: -1, _id: -1 },
      limit: 200,
    });
    const hidden = await this.graph.blockedAmong(
      me,
      found.map((c) => this.otherOf(c)),
    );
    return this.views(
      found.filter((c) => !hidden.has(this.otherOf(c))).map((c) => c._id),
    );
  }

  private async views(
    ids: readonly string[],
  ): Promise<DirectConversationView[]> {
    if (ids.length === 0) return [];
    const me = this.actor;
    const now = this.ports.now();
    const convs = await this.mongo.db.directConversations.findMany({
      filter: { _id: { $in: [...ids] } },
    });
    const order = new Map(ids.map((id, i) => [id, i]));
    convs.sort((a, b) => (order.get(a._id) ?? 0) - (order.get(b._id) ?? 0));
    const others = convs.map((c) => this.otherOf(c));
    const [cards, visibility, lastMessages, friends] = await Promise.all([
      this.graph.cards(me, others, undefined, "participants"),
      this.presence.visibilityOf([me, ...others]),
      this.messagesByIds(
        convs.flatMap((c) => (c.lastMessageId ? [c.lastMessageId] : [])),
      ),
      this.mongo.db.friendships.findMany({
        filter: {
          _id: { $in: others.map((o) => pairKey(me, o)) },
          status: "ACCEPTED",
        },
      }),
    ]);
    const friendIds = new Set(friends.map((f) => f._id));
    const unread = await Promise.all(
      convs.map((c) =>
        this.mongo.db.directMessages.count({
          conversationId: c._id,
          // A persona's answer is unread for its inviter too.
          $and: [
            { $or: [{ senderId: { $ne: me } }, { personaId: { $ne: null } }] },
          ],
          deletedAt: null,
          ...liveFilter(now),
          ...(c.reads[me] ? { createdAt: { $gt: c.reads[me] } } : {}),
        }),
      ),
    );
    const mine = visibility.get(me) ?? {
      ...defaultVisibility,
      lastSeenAt: null,
    };
    const views: DirectConversationView[] = [];
    for (const [i, conv] of convs.entries()) {
      const other = others[i] as string;
      const card = cards[i];
      if (!card) continue;
      const theirs = visibility.get(other) ?? {
        ...defaultVisibility,
        lastSeenAt: null,
      };
      const shown = seen(mine, theirs, now, "presence");
      const lastDoc = conv.lastMessageId
        ? lastMessages.get(conv.lastMessageId)
        : undefined;
      const last = lastDoc && isLive(lastDoc, now) ? lastDoc : undefined;
      views.push({
        id: conv._id,
        member: card,
        lastMessage: last ? await this.messageView(last, conv, other) : null,
        lastMessageAt: conv.lastMessageAt,
        unreadCount: unread[i] ?? 0,
        online: shown && isOnline(theirs.lastSeenAt, now),
        lastSeenAt: shown ? theirs.lastSeenAt : null,
        canSend: friendIds.has(pairKey(me, other)),
        muted: conv.mutedBy.includes(me),
        ephemeral: conv.ephemeral,
      });
    }
    return views;
  }

  private async messagesByIds(ids: readonly string[]) {
    const objectIds = ids.flatMap((id) => objectId(id) ?? []);
    if (objectIds.length === 0) return new Map<string, DirectMessageDocument>();
    const found = await this.mongo.db.directMessages.findMany({
      filter: { _id: { $in: objectIds } },
    });
    return new Map(found.map((m) => [String(m._id), m]));
  }

  private text(message: DirectMessageDocument) {
    if (message.deletedAt !== null || message.body === "") return "";
    return this.ports.unseal(String(message._id), message.body) ?? "";
  }

  private async messageView(
    message: DirectMessageDocument,
    conv: DirectConversationDocument,
    other: string,
    replies?: Map<string, DirectMessageDocument>,
    readByOtherAllowed?: boolean,
    reveal = false,
  ): Promise<DirectMessageView> {
    const me = this.actor;
    const reply = message.replyToId
      ? (replies ?? (await this.messagesByIds([message.replyToId]))).get(
          message.replyToId,
        )
      : undefined;
    const allowed = readByOtherAllowed ?? (await this.receiptsShown(me, other));
    const otherRead = conv.reads[other];
    return messageViewOf(message, {
      viewerId: me,
      text: this.text(message),
      transcript: this.unsealTranscript(message),
      replyTo: reply
        ? replyPreviewOf(
            reply,
            this.text(reply) || (this.unsealTranscript(reply) ?? ""),
            me,
          )
        : null,
      reveal,
      readByOther:
        message.senderId === me &&
        message.personaId === null &&
        allowed &&
        otherRead !== undefined &&
        otherRead.getTime() >= message.createdAt.getTime(),
    });
  }

  private unsealTranscript(message: DirectMessageDocument) {
    if (message.transcript === null) return null;
    return this.ports.unseal(`${String(message._id)}:t`, message.transcript);
  }

  private async receiptsShown(me: string, other: string) {
    const visibility = await this.presence.visibilityOf([me, other]);
    return seen(
      visibility.get(me) ?? defaultVisibility,
      visibility.get(other) ?? defaultVisibility,
      this.ports.now(),
      "receipts",
    );
  }

  // A page of the thread, the oldest of the page first; `before` is the id of
  // the oldest message already shown.
  async messages(
    conversationId: string,
    first: number | null | undefined,
    before: string | null | undefined,
  ): Promise<DirectMessagePage> {
    const { conv, other } = await this.conversation(conversationId);
    const limit = Math.min(first ?? MESSAGES_PAGE, 100);
    const cursor = before ? objectId(before) : null;
    const found = await this.mongo.db.directMessages.findMany({
      filter: {
        conversationId,
        ...liveFilter(this.ports.now()),
        ...(cursor ? { _id: { $lt: cursor } } : {}),
      },
      sort: { _id: -1 },
      limit: limit + 1,
    });
    const page = found.slice(0, limit).reverse();
    return {
      messages: await this.viewsOf(page, conv, other),
      hasMore: found.length > limit,
    };
  }

  private async viewsOf(
    page: readonly DirectMessageDocument[],
    conv: DirectConversationDocument,
    other: string,
  ) {
    const replies = await this.messagesByIds(
      page.flatMap((m) => (m.replyToId ? [m.replyToId] : [])),
    );
    const allowed = await this.receiptsShown(this.actor, other);
    return Promise.all(
      page.map((m) => this.messageView(m, conv, other, replies, allowed)),
    );
  }

  async pinned(conversationId: string) {
    const { conv, other } = await this.conversation(conversationId);
    const found = await this.mongo.db.directMessages.findMany({
      filter: {
        conversationId,
        pinned: true,
        deletedAt: null,
        ...liveFilter(this.ports.now()),
      },
      sort: { _id: -1 },
      limit: PINS_MAX,
    });
    return this.viewsOf(found, conv, other);
  }

  private async requireSendable(conversationId: string) {
    const found = await this.conversation(conversationId);
    if (!(await this.friends(this.actor, found.other))) throw notFriends();
    return found;
  }

  private async replyTarget(conversationId: string, replyToId?: string | null) {
    if (!replyToId) return null;
    const oid = objectId(replyToId);
    const target = oid
      ? await this.mongo.db.directMessages.findById(oid)
      : undefined;
    if (
      !target ||
      target.conversationId !== conversationId ||
      !isLive(target, this.ports.now())
    ) {
      throw messageNotFound();
    }
    return replyToId;
  }

  async send(input: {
    conversationId: string;
    body: string;
    replyToId?: string | null;
    viewOnce?: boolean | null;
  }) {
    const body = input.body.trim();
    if (body === "" || body.length > BODY_MAX) throw emptyMessage();
    const { conv, other } = await this.requireSendable(input.conversationId);
    const replyToId = await this.replyTarget(conv._id, input.replyToId);
    const _id = new ObjectId();
    return this.store(conv, other, {
      _id,
      kind: "TEXT",
      body: this.ports.seal(String(_id), body),
      replyToId,
      viewOnce: input.viewOnce === true,
      indexed: body,
    });
  }

  // A poll's message: its question is the text (searchable like any), the poll
  // itself is the polls service's, stored under this id first.
  async sendPoll(input: {
    conversationId: string;
    id: ObjectId;
    question: string;
  }) {
    const { conv, other } = await this.requireSendable(input.conversationId);
    return this.store(conv, other, {
      _id: input.id,
      kind: "POLL",
      body: this.ports.seal(String(input.id), input.question),
      replyToId: null,
      indexed: input.question,
    });
  }

  // A voice message: the member's `voice-clips` upload, given to the
  // conversation so both members may play it, with its transcript when the
  // speech server answers.
  async sendVoice(input: {
    conversationId: string;
    clipKey: string;
    seconds: number;
    replyToId?: string | null;
    viewOnce?: boolean | null;
  }) {
    const me = this.actor;
    const { conv, other } = await this.requireSendable(input.conversationId);
    const replyToId = await this.replyTarget(conv._id, input.replyToId);
    const audio = await this.ports.voice.read(me, input.clipKey);
    if (audio === undefined) throw voiceUnavailable();
    try {
      const text = await this.ports.voice.transcribe(audio).catch(() => null);
      const _id = new ObjectId();
      const view = await this.store(conv, other, {
        _id,
        kind: "VOICE",
        body: "",
        replyToId,
        voiceKey: input.clipKey,
        voiceSeconds: input.seconds,
        viewOnce: input.viewOnce === true,
        indexed: text?.trim() ?? "",
        transcript:
          text === null || text.trim() === ""
            ? null
            : this.ports.seal(`${String(_id)}:t`, text.trim()),
      });
      await this.ports.voice.adopt(me, input.clipKey, conv._id);
      return view;
    } catch (error) {
      await this.ports.voice.release(me, input.clipKey).catch(() => undefined);
      throw error;
    }
  }

  // The call assistant's answer, stored under the member who invited it (and
  // pays for it). It raises no notice: the two are in the call.
  async answer(
    conversationId: string,
    values: {
      _id: ObjectId;
      body: string;
      personaId: string;
      personaName: string;
    },
    invitedBy: string,
  ) {
    const { conv, other } = await this.requireSendable(conversationId);
    return this.store(
      conv,
      other,
      { ...values, kind: "TEXT", replyToId: null },
      invitedBy,
    );
  }

  private async store(
    conv: DirectConversationDocument,
    other: string,
    input: Pick<DirectMessageDocument, "_id" | "kind" | "body" | "replyToId"> &
      Partial<
        Pick<
          DirectMessageDocument,
          | "voiceKey"
          | "voiceSeconds"
          | "transcript"
          | "viewOnce"
          | "personaId"
          | "personaName"
        >
      > & { indexed?: string },
    senderId: string = this.actor,
  ) {
    const now = this.ports.now();
    const { indexed, ...values } = input;
    const message = await this.mongo.as(senderId).db.directMessages.create({
      conversationId: conv._id,
      senderId,
      expiresAt: expiryOf(conv.ephemeral, values.viewOnce === true, now),
      ...values,
    });
    if (indexed) await this.ports.search.index(message, indexed);
    const updated = await this.mongo
      .as(senderId)
      .db.directConversations.update(conv._id, {
        lastMessageAt: now,
        lastMessageId: String(message._id),
      });
    await this.emit(conv.memberIds, {
      type: "message",
      conversationId: conv._id,
      messageId: String(message._id),
      change: "new",
      // The persona that wrote it, else the member.
      memberId: message.personaId ?? senderId,
    });
    if (message.personaId === null) {
      await this.ports.notices.publish({
        type: "direct-message",
        to: other,
        from: senderId,
        conversationId: conv._id,
      });
      this.after.run(updated, message);
    }
    return this.messageView(message, updated, other);
  }

  // The message, when the viewer is a member of its conversation.
  private async requireMessage(id: string) {
    const oid = objectId(id);
    const message = oid
      ? await this.mongo.db.directMessages.findById(oid)
      : undefined;
    if (!message) throw messageNotFound();
    const { conv, other } = await this.conversation(message.conversationId);
    return { message, conv, other };
  }

  private async changed(
    conv: DirectConversationDocument,
    message: DirectMessageDocument,
    change: "edited" | "deleted" | "reaction" | "pinned" | "viewed",
  ) {
    await this.emit(conv.memberIds, {
      type: "message",
      conversationId: conv._id,
      messageId: String(message._id),
      change,
      memberId: this.actor,
    });
  }

  async edit(id: string, bodyInput: string) {
    const { message, conv, other } = await this.requireMessage(id);
    if (
      message.senderId !== this.actor ||
      message.personaId !== null ||
      message.deletedAt !== null ||
      message.kind !== "TEXT"
    ) {
      throw notEditable();
    }
    const body = bodyInput.trim();
    if (body === "" || body.length > BODY_MAX) throw emptyMessage();
    const updated = await this.mongo
      .as(this.actor)
      .db.directMessages.update(message._id, {
        body: this.ports.seal(String(message._id), body),
        editedAt: this.ports.now(),
      });
    await this.ports.search.index(updated, body);
    await this.changed(conv, updated, "edited");
    return this.messageView(updated, conv, other);
  }

  // Deletes the viewer's own message: the row stays, its text and clip are gone.
  async remove(id: string) {
    const { message, conv, other } = await this.requireMessage(id);
    if (message.senderId !== this.actor) throw notEditable();
    const updated = await this.mongo
      .as(this.actor)
      .db.directMessages.update(message._id, {
        body: "",
        transcript: null,
        voiceKey: null,
        pinned: false,
        reactions: [],
        deletedAt: this.ports.now(),
      });
    await this.ports.search.drop(String(message._id));
    await this.changed(conv, updated, "deleted");
    return this.messageView(updated, conv, other);
  }

  // Opens a view-once message the viewer did not write: its content comes back
  // once, then this viewer sees nothing (the sender's view is their own).
  async openViewOnce(id: string) {
    const { message, conv, other } = await this.requireMessage(id);
    const me = this.actor;
    const now = this.ports.now();
    if (
      !message.viewOnce ||
      message.senderId === me ||
      message.deletedAt !== null ||
      !isLive(message, now) ||
      hasOpened(message, me)
    ) {
      throw viewOnceGone();
    }
    // Claims the open atomically, so two requests never both read it.
    const claimed = await this.mongo.db.directMessages.raw.updateOne(
      { _id: message._id, "views.memberId": { $ne: me } },
      { $push: { views: { memberId: me, at: now } } } as never,
    );
    if (claimed.modifiedCount === 0) throw viewOnceGone();
    const opened = {
      ...message,
      views: [...message.views, { memberId: me, at: now }],
    };
    await this.changed(conv, opened, "viewed");
    return this.messageView(opened, conv, other, undefined, undefined, true);
  }

  // Sets the conversation's timer: either member, for new messages only.
  async setEphemeral(conversationId: string, timer: EphemeralTimer) {
    const { conv } = await this.conversation(conversationId);
    await this.mongo
      .as(this.actor)
      .db.directConversations.update(conv._id, { ephemeral: timer });
    await this.emit(conv.memberIds, {
      type: "conversation",
      conversationId: conv._id,
      what: "ephemeral",
    });
    return this.view(conv._id);
  }

  // Reacts with an emoji of the set; the same emoji again removes it, `null`
  // removes the member's reaction.
  async react(id: string, emoji: string | null) {
    if (emoji !== null && !isReaction(emoji)) throw invalidEmoji();
    const { message, conv, other } = await this.requireMessage(id);
    if (message.deletedAt !== null) throw messageNotFound();
    const me = this.actor;
    const had = message.reactions.find((r) => r.memberId === me);
    const rest = message.reactions.filter((r) => r.memberId !== me);
    const reactions =
      emoji === null || had?.emoji === emoji
        ? rest
        : [...rest, { memberId: me, emoji }];
    const updated = await this.mongo
      .as(me)
      .db.directMessages.update(message._id, { reactions });
    await this.changed(conv, updated, "reaction");
    return this.messageView(updated, conv, other);
  }

  async pin(id: string, pinned: boolean) {
    const { message, conv, other } = await this.requireMessage(id);
    if (message.deletedAt !== null) throw messageNotFound();
    if (
      pinned &&
      !message.pinned &&
      (await this.mongo.db.directMessages.count({
        conversationId: conv._id,
        pinned: true,
      })) >= PINS_MAX
    ) {
      throw pinsFull();
    }
    const updated = await this.mongo
      .as(this.actor)
      .db.directMessages.update(message._id, { pinned });
    await this.changed(conv, updated, "pinned");
    return this.messageView(updated, conv, other);
  }

  // The viewer read the thread up to now: the other sees it when both show
  // receipts.
  async markRead(conversationId: string) {
    const { conv, other } = await this.conversation(conversationId);
    const me = this.actor;
    const now = this.ports.now();
    await this.mongo.as(me).db.directConversations.update(conv._id, {
      $set: { [`reads.${me}`]: now },
    });
    if (await this.receiptsShown(me, other)) {
      await this.ports.events.publish(other, {
        type: "read",
        conversationId,
        memberId: me,
        at: now.toISOString(),
      });
    }
    return this.view(conv._id);
  }

  // Mutes or unmutes the thread for the viewer alone.
  async mute(conversationId: string, muted: boolean) {
    const { conv } = await this.conversation(conversationId);
    const me = this.actor;
    await this.mongo
      .as(me)
      .db.directConversations.update(
        conv._id,
        muted ? { $addToSet: { mutedBy: me } } : { $pull: { mutedBy: me } },
      );
    return this.view(conv._id);
  }

  // Tells the other member the viewer is typing (or stopped), when both show
  // typing. Nothing is stored.
  async typing(conversationId: string, on: boolean) {
    const { other } = await this.conversation(conversationId);
    const me = this.actor;
    const visibility = await this.presence.visibilityOf([me, other]);
    if (
      seen(
        visibility.get(me) ?? defaultVisibility,
        visibility.get(other) ?? defaultVisibility,
        this.ports.now(),
        "typing",
      ) &&
      (await this.friends(me, other))
    ) {
      await this.ports.events.publish(other, {
        type: "typing",
        conversationId,
        memberId: me,
        on,
      });
    }
    return true;
  }
}
