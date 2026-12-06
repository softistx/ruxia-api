import { generate } from "@softistx/ai-core";
import type { Viewer } from "../../../auth/viewer";
import type { AppMongo } from "../../../config/db";
import { applyDelta, evolvesOf, withoutThoughts } from "../../personas";
import { type ModelAdapters, withoutThinking } from "../conversations.adapters";
import { notFound, relationshipOff } from "../conversations.errors";
import {
  CHANGES_KEPT,
  EVALUATION_SYSTEM,
  EVALUATION_WINDOW,
  evaluationDue,
  evaluationTranscript,
  type HistoryLine,
  parseDelta,
  relationshipOf,
} from "../conversations.relationship.rules";
import { joinedText, textMessage } from "../conversations.utils";
import type { ConversationsService } from "./conversations.service";
import type { IdleService } from "./idle.service";
import type { MessagesService } from "./messages.service";
import type { Started } from "./run-end.service";

// The relationship of a companion and the member in one conversation, for one
// request: its start over (the member's own conversation only, `find` answers
// `not-found` for anyone else's) and its progression after a reply. The
// progression runs in the background from the end of a run and never fails
// it: every error is logged, without content, and ignored.
export class RelationshipService {
  constructor(
    private readonly mongo: Pick<AppMongo, "as" | "db">,
    private readonly conversations: Pick<
      ConversationsService,
      "find" | "personaOf"
    >,
    private readonly messages: Pick<MessagesService, "path">,
    private readonly idle: Pick<IdleService, "require">,
    private readonly adapters: ModelAdapters,
    private readonly warn: (message: string) => void,
    private readonly viewer: Viewer | null,
    private readonly now: () => Date,
  ) {}

  private get actor() {
    if (!this.viewer)
      throw new Error("relationship: an operation needs a viewer");
    return this.viewer.id;
  }

  // Starts the relationship over: the persona's start stage, a score of 0 and
  // no stage change kept. Refused while an answer is being written
  // (`run-in-progress`) and for a persona whose relationship does not evolve
  // (`relationship-off`).
  async reset(id: string) {
    const conversation = await this.conversations.find(id);
    const persona = await this.conversations.personaOf(conversation);
    if (persona === null || !evolvesOf(persona)) throw relationshipOff();
    await this.idle.require(conversation);
    const done = await this.mongo
      .as(this.actor)
      .db.conversations.raw.updateOne(
        { _id: conversation._id, ownerId: this.actor, activeRunId: null },
        { $set: { relationship: null } },
      );
    if (done.matchedCount === 0) throw notFound();
    return this.conversations.find(id);
  }

  // What follows a stored reply of a companion whose relationship evolves:
  // every 4th member message, one short judgement of the last messages by the
  // same model (thinking off), applied to the score and the stage. A stage
  // change is kept on the conversation for the thread to show.
  async afterReply(exchange: Started) {
    const info = exchange.relationship;
    if (info === null) return;
    try {
      const { conversation } = exchange;
      const owner = conversation.ownerId;
      const count = await this.mongo.db.messages.raw.countDocuments({
        conversationId: conversation._id,
        ownerId: owner,
        role: "user",
        deletedAt: null,
      });
      if (!evaluationDue(count)) return;
      const delta = await this.judge(exchange, info);
      if (delta === 0) return;
      const fresh = await this.mongo.db.conversations.raw.findOne({
        _id: conversation._id,
        ownerId: owner,
        deletedAt: null,
      });
      if (fresh === null) return;
      const current = relationshipOf(fresh, info.start);
      const { next, change } = applyDelta(current, delta);
      const at = this.now();
      const changes =
        change === null
          ? current.changes
          : [...current.changes, { ...change, at }].slice(-CHANGES_KEPT);
      await this.mongo.db.conversations.raw.updateOne(
        {
          _id: conversation._id,
          ownerId: owner,
          deletedAt: null,
          "relationship.updatedAt": current.updatedAt,
        },
        {
          $set: {
            relationship: {
              stage: next.stage,
              score: next.score,
              updatedAt: at,
              changes,
            },
          },
        },
      );
    } catch (error) {
      const code = (error as { code?: unknown }).code;
      this.warn(
        `relationship evaluation failed: ${typeof code === "string" ? code : (error as Error).name}`,
      );
    }
  }

  // The judge's delta for the last messages of the reply's branch: -1, 0 or 1.
  private async judge(
    exchange: Started,
    info: NonNullable<Started["relationship"]>,
  ) {
    const { conversation, assistant, model } = exchange;
    const path = await this.messages.path(conversation, assistant._id);
    const lines: HistoryLine[] = path
      .slice(-EVALUATION_WINDOW)
      .filter((message) => message.status === "done")
      .map((message) => ({
        role: message.role,
        text:
          message.role === "user"
            ? withoutThoughts(joinedText(message.parts))
            : joinedText(message.parts),
      }));
    const stage = relationshipOf(conversation, info.start).stage;
    const adapter = withoutThinking(this.adapters.adapterFor(model), model);
    const { message } = await generate(adapter, {
      system: [{ text: EVALUATION_SYSTEM }],
      messages: [textMessage("user", evaluationTranscript(lines, info, stage))],
      maxTokens: 40,
      temperature: 0,
    });
    return parseDelta(
      message.parts
        .flatMap((part) => (part.type === "text" ? [part.text] : []))
        .join(""),
    );
  }
}
