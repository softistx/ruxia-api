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
