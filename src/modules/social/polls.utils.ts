import type { PollDocument, PollVoteDocument } from "./models";
import { isOpen } from "./polls.rules";

export type PollOptionView = {
  id: string;
  text: string;
  votes: number;
  // Who voted for it; null in an anonymous poll.
  voterIds: string[] | null;
  mine: boolean;
};

export type PollView = {
  messageId: string;
  conversationId: string;
  creatorId: string;
  question: string;
  options: PollOptionView[];
  multiple: boolean;
  anonymous: boolean;
  closesAt: Date | null;
  closed: boolean;
  // How many members voted (one vote of several options counts once).
  voters: number;
};

// A poll with its live results for `viewerId`: counts per option, who voted
// unless the poll is anonymous, and the viewer's own choices.
export function pollViewOf(
  poll: PollDocument,
  votes: readonly Pick<PollVoteDocument, "memberId" | "optionIds">[],
  viewerId: string,
  now: Date,
): PollView {
  return {
    messageId: String(poll._id),
    conversationId: poll.conversationId,
    creatorId: poll.creatorId,
    question: poll.question,
    options: poll.options.map((option) => {
      const picked = votes.filter((v) => v.optionIds.includes(option.id));
      return {
        id: option.id,
        text: option.text,
        votes: picked.length,
        voterIds: poll.anonymous ? null : picked.map((v) => v.memberId),
        mine: picked.some((v) => v.memberId === viewerId),
      };
    }),
    multiple: poll.multiple,
    anonymous: poll.anonymous,
    closesAt: poll.closesAt,
    closed: !isOpen(poll, now),
    voters: votes.filter((v) => v.optionIds.length > 0).length,
  };
}
