import { defineCollection, id, type ReadDocumentOf } from "@softistx/mongo";
import { z } from "zod";
import { accountId, actors } from "../../../shared/actors";
import {
  POLL_OPTION_MAX,
  POLL_OPTIONS_MAX,
  POLL_QUESTION_MAX,
} from "../polls.rules";

// A poll: `_id` is the id of its `POLL` message in a direct conversation, a
// group or a channel (`conversationId`).
export const polls = defineCollection({
  name: "polls",
  schema: z.object({
    _id: id(),
    conversationId: z.string().min(1).max(80),
    creatorId: accountId,
    question: z.string().max(POLL_QUESTION_MAX),
    options: z
      .array(
        z.object({
          id: z.string().min(1).max(8),
          text: z.string().max(POLL_OPTION_MAX),
        }),
      )
      .max(POLL_OPTIONS_MAX),
    multiple: z.boolean().default(false),
    // An anonymous poll never shows who voted for what.
    anonymous: z.boolean().default(false),
    closesAt: z.date().nullable().default(null),
    closedAt: z.date().nullable().default(null),
  }),
  timestamps: true,
  actors,
  indexes: [{ key: { conversationId: 1 }, name: "polls_conversation" }],
});

// One member's vote: the options they picked (replaced on each vote).
export const pollVotes = defineCollection({
  name: "pollVotes",
  schema: z.object({
    _id: id(),
    pollId: z.string().min(1).max(40),
    memberId: accountId,
    optionIds: z.array(z.string().max(8)).max(POLL_OPTIONS_MAX),
  }),
  timestamps: true,
  actors,
  indexes: [
    {
      key: { pollId: 1, memberId: 1 },
      unique: true,
      name: "poll_votes_member",
    },
  ],
});

export type PollDocument = ReadDocumentOf<typeof polls>;
export type PollVoteDocument = ReadDocumentOf<typeof pollVotes>;
