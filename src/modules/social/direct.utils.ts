import type { DirectMessageDocument } from "./models";
import type { ProfileView } from "./social.utils";

export type ReactionView = { emoji: string; count: number; mine: boolean };

export type ReplyView = {
  id: string;
  senderId: string;
  kind: DirectMessageDocument["kind"];
  text: string;
  deleted: boolean;
};

export type DirectMessageView = {
  id: string;
  conversationId: string;
  senderId: string;
  mine: boolean;
  kind: DirectMessageDocument["kind"];
  text: string;
  replyTo: ReplyView | null;
  reactions: ReactionView[];
  editedAt: Date | null;
  deleted: boolean;
  pinned: boolean;
  createdAt: Date;
  voiceKey: string | null;
  voiceSeconds: number | null;
  transcript: string | null;
  readByOther: boolean;
  // A group's thread: the root this message answers in thread, and how many
  // replies a root has. Always null and 0 in a direct conversation.
  threadRootId: string | null;
  threadReplies: number;
  // The ids of the members and personas the text names.
  mentions: string[];
  // The invited persona that wrote it (the message is marked AI), else null.
  personaId: string | null;
};

export type DirectConversationView = {
  id: string;
  member: ProfileView;
  lastMessage: DirectMessageView | null;
  lastMessageAt: Date | null;
  unreadCount: number;
  online: boolean;
  lastSeenAt: Date | null;
  canSend: boolean;
  muted: boolean;
};

export type DirectMessagePage = {
  messages: DirectMessageView[];
  hasMore: boolean;
};

// The reactions of a message, grouped by emoji in the order first used.
export function reactionsOf(
  reactions: DirectMessageDocument["reactions"],
  viewerId: string,
): ReactionView[] {
  const groups = new Map<string, ReactionView>();
  for (const reaction of reactions) {
    const group = groups.get(reaction.emoji) ?? {
      emoji: reaction.emoji,
      count: 0,
      mine: false,
    };
    group.count += 1;
    group.mine = group.mine || reaction.memberId === viewerId;
    groups.set(reaction.emoji, group);
  }
  return [...groups.values()];
}

// What a message shows of itself to `viewerId`, from the texts the caller
// opened (a deleted message has none). `readByOther` is the caller's to
// decide (a group has no receipts).
export function messageViewOf(
  message: DirectMessageDocument,
  parts: {
    viewerId: string;
    text: string;
    transcript: string | null;
    replyTo: ReplyView | null;
    readByOther: boolean;
  },
): DirectMessageView {
  const live = message.deletedAt === null;
  return {
    id: String(message._id),
    conversationId: message.conversationId,
    senderId: message.senderId,
    mine: message.senderId === parts.viewerId && message.personaId === null,
    kind: message.kind,
    text: parts.text,
    replyTo: parts.replyTo,
    reactions: reactionsOf(message.reactions, parts.viewerId),
    editedAt: message.editedAt,
    deleted: !live,
    pinned: message.pinned,
    createdAt: message.createdAt,
    voiceKey: live ? message.voiceKey : null,
    voiceSeconds: message.voiceSeconds,
    transcript: live ? parts.transcript : null,
    readByOther: parts.readByOther,
    threadRootId: message.threadRootId,
    threadReplies: message.threadReplies,
    mentions: live ? message.mentions : [],
    personaId: message.personaId,
  };
}
