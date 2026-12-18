import { searchFilter } from "@softistx/mongo/search";
import type { ObjectId } from "mongodb";
import type { Viewer } from "../../../auth/viewer";
import type { AppMongo } from "../../../config/db";
import type { ConversationFilter } from "../../../generated/graphql/resolvers";
import { searchTerms, textQuery } from "../conversations.search.utils";
import type { ConversationsService } from "./conversations.service";

// The most conversations one search matches.
export const SEARCH_CAP = 500;

type Page = {
  first?: number | null | undefined;
  after?: string | null | undefined;
  filter?: ConversationFilter | null | undefined;
};

// The member's conversations narrowed by a full-text search over titles and
// message text (MongoDB text indexes), for one request. Both reads are bound
// to the viewer's `ownerId`: another member's titles and messages never match,
// the admin's included.
// Whether a search filter holds anything (`{}` when nothing was typed).
const hasFilter = (filter: object) => Object.keys(filter).length > 0;

export class SearchService {
  constructor(
    private readonly mongo: Pick<AppMongo, "as" | "db">,
    private readonly conversations: Pick<ConversationsService, "list">,
    private readonly viewer: Viewer | null,
    // The most conversations one search matches (SEARCH_CAP).
    private readonly cap: number,
  ) {}

  private get actor() {
    if (!this.viewer) throw new Error("search: an operation needs a viewer");
    return this.viewer.id;
  }

  // The list, narrowed to what `filter.search` matches when it holds a
  // searchable word.
  async list(args: Page) {
    const terms = searchTerms(args.filter?.search);
    // The trash is listed whole: a search narrows the live list only.
    if (terms.length === 0 || args.filter?.deleted === true) {
      return this.conversations.list(args);
    }
    return this.conversations.list({
      ...args,
      only: await this.matching(textQuery(terms), terms.join(" ")),
      searched: terms.join(" "),
    });
  }

  // The ids of the live conversations whose title or messages match, the most
  // recently written first, at most `cap` of them: deleted ones are dropped
  // before the cap, and the cap keeps the latest.
  //
  // `$text` finds whole words only, so a substring read of the same titles and
  // message texts (each typed word anywhere inside, accents folded) is merged
  // in: "artin" finds "Martin". A `$text` clause cannot sit in an `$or` with
  // unindexed ones, so these are separate queries. All stay bound to the
  // viewer's `ownerId`.
  private async matching(query: string, typed: string) {
    const db = this.mongo.as(this.actor).db;
    const owned = { ownerId: this.actor };
    const text = { $text: { $search: query } };
    const inTitle = searchFilter(typed, { field: "title", mode: "raw" });
    const inText = searchFilter(typed, { field: "searchText", mode: "raw" });
    const titlesOf = (match: object) =>
      db.conversations.raw
        .find(
          { ...owned, deletedAt: null, ...match },
          { projection: { _id: 1, lastMessageAt: 1 } },
        )
        .sort({ lastMessageAt: -1 })
        .limit(this.cap)
        .toArray();
    const textsOf = (match: object) =>
      db.messages.raw
        .aggregate<{ _id: ObjectId; lastMessageAt: Date }>([
          { $match: { ...owned, deletedAt: null, ...match } },
          { $group: { _id: "$conversationId" } },
          {
            $lookup: {
              from: "conversations",
              localField: "_id",
              foreignField: "_id",
              as: "conversation",
              pipeline: [
                { $match: { ...owned, deletedAt: null } },
                { $project: { lastMessageAt: 1 } },
              ],
            },
          },
          { $unwind: "$conversation" },
          { $sort: { "conversation.lastMessageAt": -1 } },
          { $limit: this.cap },
          {
            $project: { lastMessageAt: "$conversation.lastMessageAt" },
          },
        ])
        .toArray();
    const found = await Promise.all([
      titlesOf(text),
      textsOf(text),
      hasFilter(inTitle) ? titlesOf(inTitle) : [],
      hasFilter(inText) ? textsOf(inText) : [],
    ]);
    const latest = new Map(found.flat().map((hit) => [String(hit._id), hit]));
    return [...latest.values()]
      .sort((a, b) => b.lastMessageAt.getTime() - a.lastMessageAt.getTime())
      .slice(0, this.cap)
      .map((hit) => hit._id);
  }
}
