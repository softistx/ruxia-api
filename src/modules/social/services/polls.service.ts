import { ObjectId } from "mongodb";
import type { Viewer } from "../../../auth/viewer";
import type { AppMongo } from "../../../config/db";
import type { DirectEventInput } from "../direct.events";
import { isLive } from "../ephemeral.rules";
import type { PollDocument } from "../models";
import { cleanPoll, cleanVote, closeTimeOk, isOpen } from "../polls.rules";
import { type PollView, pollViewOf } from "../polls.utils";
import {
  invalidPoll,
  messageNotFound,
  notAdmin,
  notFound,
  pollClosed,
} from "../social.errors";
import type { DirectService } from "./direct.service";
import type { SocialGraph } from "./graph.service";
import type { GroupMessagesService } from "./group-messages.service";
import type { GroupsService } from "./groups.service";

export type PollTarget = "DIRECT" | "GROUP";

// The polls of the viewer's conversations, for one request. A poll is a `POLL`
// message (its question is the text) with its options and votes beside it, in
// a direct conversation, a group or a Cercle's channel. Results are read live.
export class PollsService {
  constructor(
    private readonly mongo: AppMongo,
    private readonly graph: SocialGraph,
    private readonly groups: GroupsService,
    private readonly direct: DirectService,
    private readonly groupMessages: GroupMessagesService,
    private readonly ports: {
      events: { publish: (id: string, e: DirectEventInput) => Promise<void> };
      now: () => Date;
    },
    private readonly viewer: Viewer | null,
  ) {}

  private get actor() {
    if (!this.viewer) throw new Error("social: an operation needs a viewer");
    return this.viewer.id;
  }

  // The members of the conversation a poll is in, when the viewer is one:
  // a direct conversation (neither blocked the other) or a group or channel.
  private async audience(conversationId: string) {
    const me = this.actor;
    const conv =
      await this.mongo.db.directConversations.findById(conversationId);
    if (conv) {
      const other = conv.memberIds.find((id) => id !== me) ?? me;
      if (
        !conv.memberIds.includes(me) ||
        (await this.graph.blocked(me, other))
      ) {
        throw notFound();
      }
      return { members: [...conv.memberIds], group: null };
    }
    const group = await this.groups.require(conversationId);
    return { members: group.members.map((m) => m.memberId), group };
  }

  // Makes the poll, then sends its message.
  async create(input: {
    target: PollTarget;
    targetId: string;
    question: string;
    options: readonly string[];
    multiple?: boolean | null;
    anonymous?: boolean | null;
    closesAt?: Date | null;
  }) {
    const draft = cleanPoll(input.question, input.options);
    const now = this.ports.now();
    if (!draft || (input.closesAt && !closeTimeOk(input.closesAt, now))) {
      throw invalidPoll();
    }
    const me = this.actor;
    const id = new ObjectId();
    await this.mongo.as(me).db.polls.create({
      _id: id,
      conversationId: input.targetId,
      creatorId: me,
      question: draft.question,
      options: draft.options,
      multiple: input.multiple === true,
      anonymous: input.anonymous === true,
      closesAt: input.closesAt ?? null,
    });
    try {
      return input.target === "DIRECT"
        ? await this.direct.sendPoll({
            conversationId: input.targetId,
            id,
            question: draft.question,
          })
        : await this.groupMessages.sendPoll({
            groupId: input.targetId,
            id,
            question: draft.question,
          });
    } catch (error) {
      await this.mongo.db.polls.raw.deleteOne({ _id: id } as never);
      throw error;
    }
  }

  private async load(messageId: string) {
    const oid =
      ObjectId.isValid(messageId) && messageId.length === 24
        ? new ObjectId(messageId)
        : null;
    const [poll, message] = oid
      ? await Promise.all([
          this.mongo.db.polls.findById(oid),
          this.mongo.db.directMessages.findById(oid),
        ])
      : [undefined, undefined];
    if (
      !poll ||
      !message ||
      message.deletedAt !== null ||
      !isLive(message, this.ports.now())
    ) {
      throw messageNotFound();
    }
    const audience = await this.audience(poll.conversationId);
    return { poll, audience };
  }

  private async viewOf(poll: PollDocument): Promise<PollView> {
    const votes = await this.mongo.db.pollVotes.findMany({
      filter: { pollId: String(poll._id) },
      limit: 1000,
    });
    return pollViewOf(poll, votes, this.actor, this.ports.now());
  }

  async get(messageId: string) {
    const { poll } = await this.load(messageId);
    return this.viewOf(poll);
  }

  // The poll of a message that may not be one, or not the viewer's to read:
  // null rather than a refusal (the field of a message).
  async ofMessage(messageId: string) {
    return this.get(messageId).catch(() => null);
  }

  private async changed(poll: PollDocument, members: readonly string[]) {
    for (const memberId of members) {
      await this.ports.events.publish(memberId, {
        type: "message",
        conversationId: poll.conversationId,
        messageId: String(poll._id),
        change: "poll",
        memberId: poll.anonymous ? null : this.actor,
      });
    }
  }

  // Votes: the options replace the viewer's earlier vote, none retracts it.
  async vote(messageId: string, optionIds: readonly string[]) {
    const { poll, audience } = await this.load(messageId);
    if (!isOpen(poll, this.ports.now())) throw pollClosed();
    const picked = cleanVote(poll, optionIds);
    if (picked === null) throw invalidPoll();
    const me = this.actor;
    await this.mongo
      .as(me)
      .db.pollVotes.upsert(
        { pollId: String(poll._id), memberId: me },
        { optionIds: picked },
      );
    await this.changed(poll, audience.members);
    return this.viewOf(poll);
  }

  // Closes the poll now: its creator, or an admin of its group or channel.
  async close(messageId: string) {
    const { poll, audience } = await this.load(messageId);
    const me = this.actor;
    const admin =
      audience.group?.members.some(
        (m) => m.memberId === me && m.role === "ADMIN",
      ) ?? false;
    if (poll.creatorId !== me && !admin) throw notAdmin();
    if (poll.closedAt === null) {
      await this.mongo
        .as(me)
        .db.polls.update(poll._id, { closedAt: this.ports.now() });
    }
    await this.changed(poll, audience.members);
    return this.viewOf((await this.mongo.db.polls.findById(poll._id)) ?? poll);
  }
}
