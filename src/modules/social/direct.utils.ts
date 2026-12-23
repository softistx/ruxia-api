import type { EphemeralTimer } from "./ephemeral.rules";
import { concealed, hasOpened } from "./ephemeral.rules";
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

// A call summary as a message carries it; its transcript is read apart.
export type CallSummaryView = {
  callId: string;
  summary: string | null;
  startedAt: Date;
  endedAt: Date;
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
  // The name of a call assistant that wrote it, else null.
  personaName: string | null;
  // When it disappears (null: it stays), whether it is view-once, and whether
  // the viewer already opened it (a view-once message the viewer did not write
  // shows no content in a list: only `openViewOnce` returns it, once).
  expiresAt: Date | null;
  viewOnce: boolean;
  viewOnceOpened: boolean;
  // The call a `CALL_SUMMARY` message is about; null for any other.
  callSummary: CallSummaryView | null;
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
  ephemeral: EphemeralTimer;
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

// The preview of the message a reply answers: a view-once message shows no
// content to anyone but its sender.
export function replyPreviewOf(
  reply: DirectMessageDocument,
  text: string,
  viewerId: string,
): ReplyView {
  return {
    id: String(reply._id),
    senderId: reply.senderId,
    kind: reply.kind,
    text: concealed(reply, viewerId) ? "" : text,
    deleted: reply.deletedAt !== null,
  };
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
    // The one open of a view-once message returns its content.
    reveal?: boolean;
  },
): DirectMessageView {
  const hidden = concealed(message, parts.viewerId) && parts.reveal !== true;
  const alive = message.deletedAt === null;
  const live = alive && !hidden;
  return {
    id: String(message._id),
    conversationId: message.conversationId,
    senderId: message.senderId,
    mine: message.senderId === parts.viewerId && message.personaId === null,
    kind: message.kind,
    text: hidden ? "" : parts.text,
    replyTo: parts.replyTo,
    reactions: reactionsOf(message.reactions, parts.viewerId),
    editedAt: message.editedAt,
    deleted: !alive,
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
    personaName: message.personaName,
    expiresAt: message.expiresAt,
    viewOnce: message.viewOnce,
    viewOnceOpened: hasOpened(message, parts.viewerId),
    callSummary: live ? callSummaryOf(message, parts.text) : null,
  };
}

function callSummaryOf(
  message: DirectMessageDocument,
  text: string,
): CallSummaryView | null {
  if (!message.call) return null;
  const { callId, startedAt, endedAt } = message.call;
  return { callId, summary: text || null, startedAt, endedAt };
}
