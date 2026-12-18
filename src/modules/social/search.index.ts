import { ObjectId } from "mongodb";
import type { AppMongo } from "../../config/db";
import { blindWord } from "../../config/search";
import type { MessageSearchPort } from "./direct.integrity";
import { isEphemeral } from "./ephemeral.rules";
import {
  SEARCH_TERMS_PER_MESSAGE,
  SEARCH_TERMS_PER_QUERY,
  wordsOf,
} from "./search.rules";

// The words of a text as the index keeps them: keyed hashes, never the words.
// Whole words only, by design: matching inside a word would need the words
// stored in plain text, and the index must never hold them (privacy).
export const termsOf = (text: string, max = SEARCH_TERMS_PER_MESSAGE) =>
  wordsOf(text, max).map(blindWord);

// What `$text` reads for a query: every word a quoted phrase, so all of them
// must be in the message.
export const textQueryOf = (query: string) => {
  const terms = termsOf(query, SEARCH_TERMS_PER_QUERY);
  return terms.length === 0 ? null : terms.map((term) => `"${term}"`).join(" ");
};

// Keeps `messageSearch` up: a message that may be searched is indexed from its
// text (a voice message from its transcript, a poll from its question); an
// ephemeral one, an empty one and a deleted one are not, or no longer.
export class MessageIndex implements MessageSearchPort {
  constructor(private readonly mongo: AppMongo) {}

  async index(
    message: Parameters<MessageSearchPort["index"]>[0],
    text: string,
  ) {
    const _id = String(message._id);
    const terms = isEphemeral(message) ? [] : termsOf(text);
    if (terms.length === 0) return this.drop(_id);
    await this.mongo.as(message.senderId).db.messageSearch.upsert(
      { _id: message._id },
      {
        conversationId: message.conversationId,
        senderId: message.senderId,
        kind: message.kind,
        terms: terms.join(" "),
        sentAt: message.createdAt,
      },
    );
  }

  async drop(id: string) {
    if (!ObjectId.isValid(id)) return;
    await this.mongo.db.messageSearch.raw.deleteOne({
      _id: new ObjectId(id),
    } as never);
  }
}
