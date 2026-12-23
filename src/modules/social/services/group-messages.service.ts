import { ObjectId } from "mongodb";
import type { Viewer } from "../../../auth/viewer";
import type { AppMongo } from "../../../config/db";
import { BODY_MAX, isReaction, MESSAGES_PAGE, PINS_MAX } from "../direct.rules";
import {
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
import type { GroupPorts } from "../groups.integrity";
import { mentionedHandles, personaHandle } from "../groups.rules";
import { roleIn } from "../groups.utils";
import type { DirectMessageDocument, GroupDocument } from "../models";
import {
  emptyMessage,
  invalidEmoji,
  messageNotFound,
  notEditable,
  pinsFull,
  viewOnceGone,
  voiceUnavailable,
} from "../social.errors";
import type { GroupsService } from "./groups.service";

const objectId = (id: string) =>
  ObjectId.isValid(id) && id.length === 24 ? new ObjectId(id) : null;

// What happens once a message of a group is stored: the personas that may
// answer it. Passed by the wiring (the personas service is built after).
export type AfterGroupSend = (
  group: GroupDocument,
  message: DirectMessageDocument,
) => void;

// The messages of the viewer's groups, for one request. They are the
// `directMessages` rows of the direct conversations, with the group's id as
// `conversationId`; reply, reactions, edit, delete, pin and voice work as in a
// direct conversation. A group has no read receipts and no typing gate: every
// member sees both. A reply "in thread" is stored with `threadRootId` and
// stays out of the main list.
export class GroupMessagesService {
  constructor(
    private readonly mongo: AppMongo,
    private readonly groups: GroupsService,
    private readonly ports: GroupPorts,
    private readonly after: { run: AfterGroupSend },
    private readonly viewer: Viewer | null,
  ) {}

  private get actor() {
    if (!this.viewer) throw new Error("social: an operation needs a viewer");
    return this.viewer.id;
  }

  private async byIds(ids: readonly string[]) {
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

  private transcript(message: DirectMessageDocument) {
    if (message.transcript === null) return null;
    return this.ports.unseal(`${String(message._id)}:t`, message.transcript);
  }

  private view(
    message: DirectMessageDocument,
    replies: Map<string, DirectMessageDocument>,
    reveal = false,
  ): DirectMessageView {
    const reply = message.replyToId
      ? replies.get(message.replyToId)
      : undefined;
    return messageViewOf(message, {
      viewerId: this.actor,
      text: this.text(message),
      transcript: this.transcript(message),
      replyTo: reply
        ? replyPreviewOf(
            reply,
            this.text(reply) || (this.transcript(reply) ?? ""),
            this.actor,
          )
        : null,
      readByOther: false,
      reveal,
    });
  }

  private async views(page: readonly DirectMessageDocument[]) {
    const replies = await this.byIds(
      page.flatMap((m) => (m.replyToId ? [m.replyToId] : [])),
    );
    return page.map((m) => this.view(m, replies));
  }

  // A page of the main thread, the oldest of the page first; `before` is the
  // id of the oldest message already shown. Replies in thread are not here.
  async messages(
    groupId: string,
    first: number | null | undefined,
    before?: string | null,
  ): Promise<DirectMessagePage> {
    await this.groups.require(groupId);
    const limit = Math.min(first ?? MESSAGES_PAGE, 100);
    const cursor = before ? objectId(before) : null;
    const found = await this.mongo.db.directMessages.findMany({
      filter: {
        conversationId: groupId,
        threadRootId: null,
        ...liveFilter(this.ports.now()),
        ...(cursor ? { _id: { $lt: cursor } } : {}),
      },
      sort: { _id: -1 },
      limit: limit + 1,
    });
    return {
      messages: await this.views(found.slice(0, limit).reverse()),
      hasMore: found.length > limit,
    };
  }

  // A message and its replies in thread, the oldest first.
  async thread(rootId: string): Promise<DirectMessageView[]> {
    const root = await this.requireMessage(rootId);
    if (root.threadRootId !== null) throw messageNotFound();
    const replies = await this.mongo.db.directMessages.findMany({
      filter: {
        conversationId: root.conversationId,
        threadRootId: rootId,
        ...liveFilter(this.ports.now()),
      },
      sort: { _id: 1 },
      limit: 500,
    });
    return this.views([root, ...replies]);
  }

  async pinned(groupId: string) {
    await this.groups.require(groupId);
    const found = await this.mongo.db.directMessages.findMany({
      filter: {
        conversationId: groupId,
        pinned: true,
        deletedAt: null,
        ...liveFilter(this.ports.now()),
      },
      sort: { _id: -1 },
      limit: PINS_MAX,
    });
    return this.views(found);
  }

  // The last message of each group: the field of a list of groups, batched in
  // one read.
  async lastOf(ids: readonly string[]) {
    const found = await this.byIds(ids);
    const now = this.ports.now();
    const docs = ids.flatMap((id) => {
      const doc = found.get(id);
      return doc && isLive(doc, now) ? [doc] : [];
    });
    const views = await this.views(docs);
    return new Map(views.map((v) => [v.id, v]));
  }

  private async replyTarget(groupId: string, replyToId?: string | null) {
    if (!replyToId) return null;
    const target = (await this.byIds([replyToId])).get(replyToId);
    if (
      !target ||
      target.conversationId !== groupId ||
      !isLive(target, this.ports.now())
    ) {
      throw messageNotFound();
    }
    return replyToId;
  }

  // The thread a reply in thread joins: the root is a message of the group
  // that is not itself a reply.
  private async threadRoot(groupId: string, rootId?: string | null) {
    if (!rootId) return null;
    const root = (await this.byIds([rootId])).get(rootId);
    if (
      !root ||
      root.conversationId !== groupId ||
      root.threadRootId !== null ||
      root.deletedAt !== null
    ) {
      throw messageNotFound();
    }
    return rootId;
  }

  // The ids a text names: members of the group by `@handle`, and the group's
  // personas by their name.
  private async mentionsOf(group: GroupDocument, body: string) {
    const handles = mentionedHandles(body);
    if (handles.length === 0) return [];
    const [profiles, personas] = await Promise.all([
      this.mongo.db.profiles.findMany({
        filter: { handle: { $in: handles } },
      }),
      group.personas.length === 0
        ? []
        : this.mongo.db.personas.findMany({
            filter: {
              _id: {
                $in: group.personas
                  .filter((p) => ObjectId.isValid(p.personaId))
                  .map((p) => new ObjectId(p.personaId)),
              },
            },
          }),
    ]);
    const members = new Set(group.members.map((m) => m.memberId));
    return [
      ...profiles.map((p) => p._id).filter((id) => members.has(id)),
      ...personas
        .filter((p) => handles.includes(personaHandle(p.name)))
        .map((p) => String(p._id)),
    ];
  }

  async send(input: {
    groupId: string;
    body: string;
    replyToId?: string | null;
    threadRootId?: string | null;
    viewOnce?: boolean | null;
  }) {
    const body = input.body.trim();
    if (body === "" || body.length > BODY_MAX) throw emptyMessage();
    const group = await this.groups.require(input.groupId);
    const replyToId = await this.replyTarget(group._id, input.replyToId);
    const threadRootId = await this.threadRoot(group._id, input.threadRootId);
    const _id = new ObjectId();
    return this.store(group, {
      _id,
      kind: "TEXT",
      body: this.ports.seal(String(_id), body),
      replyToId,
      threadRootId,
      viewOnce: input.viewOnce === true,
      indexed: body,
      mentions: await this.mentionsOf(group, body),
    });
  }

  // A poll's message: the question is its text; the poll itself is the polls
  // service's, stored under this id first.
  async sendPoll(input: { groupId: string; id: ObjectId; question: string }) {
    const group = await this.groups.require(input.groupId);
    return this.store(group, {
      _id: input.id,
      kind: "POLL",
      body: this.ports.seal(String(input.id), input.question),
      replyToId: null,
      indexed: input.question,
    });
  }

  async sendVoice(input: {
    groupId: string;
    clipKey: string;
    seconds: number;
    replyToId?: string | null;
    threadRootId?: string | null;
    viewOnce?: boolean | null;
  }) {
    const me = this.actor;
    const group = await this.groups.require(input.groupId);
    const replyToId = await this.replyTarget(group._id, input.replyToId);
    const threadRootId = await this.threadRoot(group._id, input.threadRootId);
    const audio = await this.ports.voice.read(me, input.clipKey);
    if (audio === undefined) throw voiceUnavailable();
    try {
      const text = await this.ports.voice.transcribe(audio).catch(() => null);
      const _id = new ObjectId();
      const heard = text === null || text.trim() === "" ? null : text.trim();
      const view = await this.store(group, {
        _id,
        kind: "VOICE",
        body: "",
        replyToId,
        threadRootId,
        voiceKey: input.clipKey,
        voiceSeconds: input.seconds,
        viewOnce: input.viewOnce === true,
        indexed: heard ?? "",
        transcript:
          heard === null ? null : this.ports.seal(`${String(_id)}:t`, heard),
        mentions: heard === null ? [] : await this.mentionsOf(group, heard),
      });
      await this.ports.voice.adopt(me, input.clipKey, group._id);
      return view;
    } catch (error) {
      await this.ports.voice.release(me, input.clipKey).catch(() => undefined);
      throw error;
    }
  }

  // Stores a message of the viewer (or of a persona they invited), tells the
  // members and raises the notices: a mention for a member it names (even when
  // the group is muted), a plain message for the others.
  async store(
    group: GroupDocument & { cercleId?: string | null },
    values: Pick<DirectMessageDocument, "_id" | "kind" | "body" | "replyToId"> &
      Partial<
        Pick<
          DirectMessageDocument,
          | "voiceKey"
          | "voiceSeconds"
          | "transcript"
          | "threadRootId"
          | "mentions"
          | "personaId"
          | "personaName"
          | "viewOnce"
        >
      > & { indexed?: string },
    senderId: string = this.actor,
  ) {
    const now = this.ports.now();
    const { indexed, ...fields } = values;
    const message = await this.mongo.as(senderId).db.directMessages.create({
      conversationId: group._id,
      senderId,
      expiresAt: expiryOf(group.ephemeral, fields.viewOnce === true, now),
      ...fields,
    });
    if (indexed) await this.ports.search.index(message, indexed);
    if (message.threadRootId !== null) {
      const root = objectId(message.threadRootId);
      if (root) {
        await this.mongo.db.directMessages.raw.updateOne({ _id: root }, {
          $inc: { threadReplies: 1 },
        } as never);
      }
    }
    await this.groups.patch(group._id, {
      $set: {
        lastMessageAt: now,
        lastMessageId: String(message._id),
        // The author has read their own message.
        [`reads.${senderId}`]: now,
      },
    });
    for (const member of group.members) {
      await this.ports.events.publish(member.memberId, {
        type: "message",
        conversationId: group._id,
        messageId: String(message._id),
        change: "new",
        // The persona that wrote it, else the member.
        memberId: message.personaId ?? senderId,
      });
    }
    if (message.personaId === null) {
      this.ports.background.run("group notices", async () => {
        // A channel of a Cercle notifies only the members it names.
        const channel = group.cercleId ?? null;
        for (const member of group.members) {
          if (member.memberId === senderId) continue;
          const mentioned = message.mentions.includes(member.memberId);
          if (channel !== null) {
            if (!mentioned) continue;
            await this.ports.notices.publish({
              type: "cercle-mention",
              to: member.memberId,
              from: senderId,
              conversationId: group._id,
              cercleId: channel,
            });
            continue;
          }
          await this.ports.notices.publish({
            type: mentioned ? "group-mention" : "group-message",
            to: member.memberId,
            from: senderId,
            conversationId: group._id,
          });
        }
      });
      this.after.run(group, message);
    }
    return this.view(
      message,
      await this.byIds(message.replyToId ? [message.replyToId] : []),
    );
  }

  // The message, when the viewer is a member of its group.
  private async requireMessage(id: string) {
    const message = (await this.byIds([id])).get(id);
    if (!message) throw messageNotFound();
    await this.groups.require(message.conversationId);
    return message;
  }

  private async changed(
    message: DirectMessageDocument,
    change: "edited" | "deleted" | "reaction" | "pinned" | "viewed",
  ) {
    const group = await this.groups.require(message.conversationId);
    for (const member of group.members) {
      await this.ports.events.publish(member.memberId, {
        type: "message",
        conversationId: group._id,
        messageId: String(message._id),
        change,
        memberId: this.actor,
      });
    }
  }

  private async viewOf(message: DirectMessageDocument) {
    return this.view(
      message,
      await this.byIds(message.replyToId ? [message.replyToId] : []),
    );
  }

  async edit(id: string, bodyInput: string) {
    const message = await this.requireMessage(id);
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
    const group = await this.groups.require(message.conversationId);
    const updated = await this.mongo
      .as(this.actor)
      .db.directMessages.update(message._id, {
        body: this.ports.seal(String(message._id), body),
        editedAt: this.ports.now(),
        mentions: await this.mentionsOf(group, body),
      });
    await this.ports.search.index(updated, body);
    await this.changed(updated, "edited");
    return this.viewOf(updated);
  }

  // Deletes the viewer's own message, or a message of a persona they invited:
  // the row stays, its text and clip are gone. In a Cercle's channel its owner
  // and moderators delete any message.
  async remove(id: string) {
    const message = await this.requireMessage(id);
    if (message.senderId !== this.actor) {
      const group = await this.groups.require(message.conversationId);
      if (group.cercleId === null || roleIn(group, this.actor) !== "ADMIN") {
        throw notEditable();
      }
    }
    const updated = await this.mongo
      .as(this.actor)
      .db.directMessages.update(message._id, {
        body: "",
        transcript: null,
        voiceKey: null,
        pinned: false,
        reactions: [],
        mentions: [],
        deletedAt: this.ports.now(),
      });
    await this.ports.search.drop(String(message._id));
    await this.changed(updated, "deleted");
    return this.viewOf(updated);
  }

  // Opens a view-once message the viewer did not write: its content comes back
  // once.
  async openViewOnce(id: string) {
    const message = await this.requireMessage(id);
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
    const claimed = await this.mongo.db.directMessages.raw.updateOne(
      { _id: message._id, "views.memberId": { $ne: me } },
      { $push: { views: { memberId: me, at: now } } } as never,
    );
    if (claimed.modifiedCount === 0) throw viewOnceGone();
    const opened = {
      ...message,
      views: [...message.views, { memberId: me, at: now }],
    };
    await this.changed(opened, "viewed");
    return this.view(
      opened,
      await this.byIds(message.replyToId ? [message.replyToId] : []),
      true,
    );
  }

  // Sets the timer of a group (its admins) or of a Cercle's channel (its
  // moderators), for new messages only.
  async setEphemeral(groupId: string, timer: EphemeralTimer) {
    const group = await this.groups.requireAdmin(groupId);
    await this.groups.patch(group._id, { $set: { ephemeral: timer } });
    for (const member of group.members) {
      await this.ports.events.publish(member.memberId, {
        type: "group",
        conversationId: group._id,
        what: "ephemeral",
      });
    }
    return (await this.groups.require(groupId)).ephemeral;
  }

  async react(id: string, emoji: string | null) {
    if (emoji !== null && !isReaction(emoji)) throw invalidEmoji();
    const message = await this.requireMessage(id);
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
    await this.changed(updated, "reaction");
    return this.viewOf(updated);
  }

  async pin(id: string, pinned: boolean) {
    const message = await this.requireMessage(id);
    if (message.deletedAt !== null) throw messageNotFound();
    if (
      pinned &&
      !message.pinned &&
      (await this.mongo.db.directMessages.count({
        conversationId: message.conversationId,
        pinned: true,
      })) >= PINS_MAX
    ) {
      throw pinsFull();
    }
    const updated = await this.mongo
      .as(this.actor)
      .db.directMessages.update(message._id, { pinned });
    await this.changed(updated, "pinned");
    return this.viewOf(updated);
  }

  // Tells the other members the viewer is typing (or stopped). Nothing is
  // stored.
  async typing(groupId: string, on: boolean) {
    const group = await this.groups.require(groupId);
    const me = this.actor;
    for (const member of group.members) {
      if (member.memberId === me) continue;
      await this.ports.events.publish(member.memberId, {
        type: "typing",
        conversationId: groupId,
        memberId: me,
        on,
      });
    }
    return true;
  }
}
