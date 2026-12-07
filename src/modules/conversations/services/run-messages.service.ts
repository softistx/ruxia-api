import { isObjectIdString } from "@softistx/mongo";
import { ObjectId } from "mongodb";
import type { Viewer } from "../../../auth/viewer";
import type { AppMongo } from "../../../config/db";
import { exhausted } from "../../../shared/errors";
import { isDuplicateKey, retryWriteConflicts } from "../../../shared/retry";
import type { Tx } from "../../../shared/tx";
import type { AttachmentsService } from "../../attachments";
import { actionDocs, type Proposals } from "../conversations.actions.utils";
import { runInProgress } from "../conversations.errors";
import {
  assistantMessageDoc,
  type Exchange,
  type Finish,
  userMessageDoc,
} from "../conversations.exchange.utils";
import {
  endMessage,
  failMessage,
  freeConversation,
  heardMessage,
  spendIncrement,
  takeConversation,
} from "../conversations.writes.utils";
import type { MessageDocument } from "../models";

export type { Exchange, Finish } from "../conversations.exchange.utils";

// The messages a run writes, for one request: the exchange a send inserts,
// the end a run gives its answer, and the release of a run that cannot end.
// Every write is bound to the viewer (`ownerId`).
export class RunMessagesService {
  constructor(
    private readonly mongo: Pick<AppMongo, "as" | "db">,
    private readonly viewer: Viewer | null,
    private readonly now: () => Date,
    private readonly attachments: Pick<AttachmentsService, "link">,
  ) {}

  private get actor() {
    if (!this.viewer) throw new Error("messages: an operation needs a viewer");
    return this.viewer.id;
  }

  private get db() {
    return this.mongo.as(this.actor).db;
  }

  // The assistant message a run id names (the run's id is the message's), the
  // viewer's own; undefined for anything else.
  async ofRun(runId: string): Promise<MessageDocument | undefined> {
    if (!isObjectIdString(runId)) return undefined;
    return this.db.messages.findFirst({
      _id: runId,
      ownerId: this.actor,
      role: "assistant",
    });
  }

  // Cuts a stopped reply to the words the member heard of it (a voice
  // conversation's barge-in): its last text part becomes `heard` when `heard`
  // is a non-empty strict start of it. False when nothing changed.
  async keepHeard(runId: string, heard: string): Promise<boolean> {
    const message = await this.ofRun(runId);
    if (message?.status !== "stopped" || heard === "") return false;
    const index = message.parts.findLastIndex((part) => part.type === "text");
    const part = message.parts[index];
    if (
      part?.type !== "text" ||
      part.text.length <= heard.length ||
      !part.text.startsWith(heard)
    ) {
      return false;
    }
    const cut = heardMessage(message, index, heard, this.actor, this.now());
    const written = await this.db.messages.raw.updateOne(
      cut.filter,
      cut.update,
    );
    return written.modifiedCount > 0;
  }

  // The user's message (DONE) and the assistant's (STREAMING, its id the run's
  // id) written under `parentId`, and the conversation pointed at them, in one
  // transaction. The conversation is taken only while no run is active, so a
  // second call is `run-in-progress` and writes nothing.
  async insertExchange(input: Exchange) {
    const at = this.now();
    const { assistantId } = input;
    return retryWriteConflicts(
      () =>
        this.mongo.as(this.actor).transaction(async (tx) => {
          const { filter, update } = takeConversation({
            conversationId: input.conversation._id,
            actor: this.actor,
            assistantId,
            modelId: input.modelId,
            at,
          });
          const taken = await tx.db.conversations.raw.updateOne(
            filter,
            update,
            tx.session === undefined ? {} : { session: tx.session },
          );
          if (taken.matchedCount === 0) throw runInProgress();
          return this.createPair(tx, input, assistantId, at);
        }),
      exhausted,
    );
  }

  // Ends a streaming message, once: false when something else did first. On
  // success the actions it proposed are stored, the conversation is released
  // (`activeRunId` null, `lastMessageAt` moved to the end of the answer) and the message's cost and usage are added
  // to the spend ledger, in the same transaction.
  async finalise(
    message: Pick<MessageDocument, "_id" | "conversationId">,
    end: Finish,
    proposed: Proposals["proposed"] = [],
  ): Promise<boolean> {
    const at = this.now();
    return retryWriteConflicts(
      () =>
        this.mongo.as(this.actor).transaction(async (tx) => {
          const options =
            tx.session === undefined ? {} : { session: tx.session };
          const done = endMessage(message, end, this.actor, at);
          const ended = await tx.db.messages.raw.findOneAndUpdate(
            done.filter,
            done.update,
            {
              ...options,
              returnDocument: "after",
              projection: { ownerId: 1, modelId: 1, createdAt: 1 },
            },
          );
          if (ended === null) return false;
          // The actions the answer proposes are stored in this transaction: the
          // message never carries an id with no document, and a stop that won
          // leaves none.
          if (proposed.length > 0) {
            await tx.db.proposedActions.raw.insertMany(
              actionDocs(message, this.actor, proposed, at),
              options,
            );
          }
          // The message's figures join the spend ledger in the same
          // transaction, so the spend counts it once and survives a purge.
          const added = spendIncrement(ended, end, at);
          if (added !== null) {
            await tx.db.spend.raw.updateOne(added.filter, added.update, {
              ...options,
              upsert: true,
            });
          }
          const freed = freeConversation({
            conversationId: message.conversationId,
            runId: String(message._id),
            actor: this.actor,
            at,
            ended: true,
          });
          await tx.db.conversations.raw.updateOne(
            freed.filter,
            freed.update,
            options,
          );
          return true;
        }),
      exhausted,
      // The spend upsert's `spend_one` race on a month's first message.
      isDuplicateKey,
    );
  }

  // The last resort for a run that cannot end: the message still STREAMING
  // becomes FAILED with `code` and the conversation is freed, each only while
  // it still names this run. One conditional write apiece, no transaction (the
  // database may be failing); false when nothing was held.
  async release(
    runId: string,
    conversationId: ObjectId,
    code: string,
  ): Promise<boolean> {
    const at = this.now();
    const failed = failMessage(new ObjectId(runId), code, this.actor, at);
    const ended = await this.db.messages.raw.updateOne(
      failed.filter,
      failed.update,
    );
    const freed = freeConversation({
      conversationId,
      runId,
      actor: this.actor,
      at,
      ended: false,
    });
    const free = await this.db.conversations.raw.updateOne(
      freed.filter,
      freed.update,
    );
    return ended.matchedCount + free.matchedCount > 0;
  }

  // The member's message, its files linked to it in the same transaction.
  private async createUser(
    tx: Tx,
    input: Exclude<Exchange, { user: MessageDocument }>,
    conversationId: ObjectId,
    at: Date,
  ) {
    const files = input.attachments ?? [];
    const user = await tx.db.messages.create({
      ...userMessageDoc({
        id: new ObjectId(),
        actor: this.actor,
        conversationId,
        parentId: input.parentId,
        text: input.text,
        files,
        at,
      }),
    });
    await this.attachments.link(tx, files, conversationId, user._id);
    return user;
  }

  private async createPair(
    tx: Tx,
    input: Exchange,
    assistantId: ObjectId,
    at: Date,
  ) {
    const { conversation, modelId } = input;
    const user =
      "user" in input
        ? input.user
        : await this.createUser(tx, input, conversation._id, at);
    const assistant = await tx.db.messages.create(
      assistantMessageDoc({
        actor: this.actor,
        conversationId: conversation._id,
        assistantId,
        parentId: user._id,
        modelId,
        ...(input.spoken === undefined ? {} : { spoken: input.spoken }),
        at,
      }),
    );
    return { user, assistant };
  }
}
