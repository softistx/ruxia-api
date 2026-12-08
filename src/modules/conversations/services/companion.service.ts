import type { ObjectId } from "mongodb";
import type { Viewer } from "../../../auth/viewer";
import type { AppMongo } from "../../../config/db";
import type { Throttle } from "../../../limits/throttle";
import type { ConversationErasure } from "../conversations.erase";
import {
  limitedReset,
  notACompanion,
  notFound,
  runInProgress,
} from "../conversations.errors";
import type {
  ConversationMemory,
  ConversationModels,
  ConversationPersonas,
} from "../conversations.integrity";
import { screenedScene } from "../conversations.utils";
import type { ConversationsService } from "./conversations.service";
import type { IdleService } from "./idle.service";

// The member's single conversation with a companion, for one request: the
// resolver ran the guard first (a member). Everything is the member's own
// (`ConversationsService.open` reads only their threads, and the memory keys
// on the member), so another member's data is never reached.
export class CompanionService {
  constructor(
    private readonly mongo: Pick<AppMongo, "as" | "db">,
    private readonly conversations: Pick<ConversationsService, "open">,
    private readonly personas: Pick<ConversationPersonas, "find">,
    private readonly models: Pick<ConversationModels, "enabled">,
    private readonly memory: Pick<ConversationMemory, "clear">,
    private readonly erasure: ConversationErasure,
    private readonly idle: Pick<IdleService, "require">,
    private readonly limit: Throttle["resets"],
    private readonly viewer: Viewer | null,
    private readonly now: () => Date,
  ) {}

  private get actor() {
    if (!this.viewer) throw new Error("companion: an operation needs a viewer");
    return this.viewer.id;
  }

  // Starts the companion's thread afresh, for good ("a memory wipe"). The
  // ids of what the thread holds are read first, then the thread document
  // goes, in one write that only matches while no answer is being written
  // (`run-in-progress` otherwise, nothing erased; `not-found` when the thread
  // vanished meanwhile):
  // no title, project or pin, the persona's default model, the scene
  // `scenario` (trimmed; blank or absent follows the persona's own), no
  // leaf. Then the messages (every branch), attachments, artifacts, exports
  // and their files of that snapshot are erased, the member's memory of the persona is
  // cleared, and so are the member's retired threads of the persona, and its
  // older plain ones (`companion: null`, from before the persona became a
  // companion). It is
  // the same conversation document, so the member still has exactly one
  // thread. Counted against the account's limit first. Each later step is
  // idempotent: a failure part-way is finished by running the reset again.
  async reset(personaId: string, scenario: string | null | undefined) {
    await limitedReset(this.limit(this.actor));
    const persona = await this.personas.find(personaId);
    if (persona.type !== "companion") throw notACompanion();
    const thread = await this.conversations.open(personaId);
    await this.idle.require(thread);
    const at = this.now();
    // Read before the write: only what exists now is erased, so a send that
    // commits right after the write survives.
    const held = await this.erasure.snapshot(thread._id);
    const fresh = await this.restart(thread._id, persona, scenario, at);
    await this.erasure.erase(thread._id, held);
    await this.memory.clear(personaId);
    await this.dropOlder(persona._id);
    return fresh;
  }

  private async dropOlder(personaId: ObjectId) {
    const conversations = this.mongo.db.conversations.raw;
    const older = {
      ownerId: this.actor,
      personaId,
      companion: { $in: ["retired" as const, null] },
    };
    for (const old of await conversations.find(older).toArray()) {
      await this.erasure.erase(old._id);
      await conversations.deleteOne({ _id: old._id });
    }
  }

  private async restart(
    id: ObjectId,
    persona: { name: string; avatarKey: string | null; defaultModelId: string },
    scenario: string | null | undefined,
    at: Date,
  ) {
    const kept = (await this.models.enabled(persona.defaultModelId))
      ? { modelId: persona.defaultModelId }
      : {};
    const done = await this.mongo.db.conversations.raw.updateOne(
      { _id: id, ownerId: this.actor, activeRunId: null },
      {
        $set: {
          ...kept,
          personaSnapshot: { name: persona.name, avatarKey: persona.avatarKey },
          title: null,
          pinned: false,
          projectId: null,
          scenario: screenedScene(scenario),
          activeLeafId: null,
          relationship: null,
          archivedAt: null,
          lastMessageAt: at,
          lastReadAt: at,
          updatedAt: at,
        },
        $inc: { version: 1 },
      },
    );
    const read = await this.mongo
      .as(this.actor)
      .db.conversations.findFirst({ _id: id });
    // Nothing matched: a run took the thread meanwhile, or it is gone.
    if (done.matchedCount === 0) throw read ? runInProgress() : notFound();
    if (!read) throw notFound();
    return read;
  }
}
