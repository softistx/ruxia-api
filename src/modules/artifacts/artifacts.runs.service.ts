import type { AnyTool } from "@softistx/ai-core";
import { isObjectIdString } from "@softistx/mongo";
import type { ObjectId } from "mongodb";
import type { ConversationDocument } from "@/modules/conversations/models";
import type { PersonaDocument } from "@/modules/personas/models";
import type { Viewer } from "../../auth/viewer";
import type { AppMongo } from "../../config/db";
import { invalidInput, unavailable } from "../../shared/errors";
import {
  artifactNotFound,
  tooManyArtifacts,
  tooManyVersions,
} from "./artifacts.errors";
import type { ArtifactDocument } from "./artifacts.model";
import {
  type ArtifactKind,
  contentIssues,
  MAX_ARTIFACTS,
  MAX_VERSIONS,
  titleIssues,
} from "./artifacts.rules";
import { artifactTools } from "./artifacts.tools";

// The run a write belongs to: the member's conversation and the assistant
// message whose run makes the artifact.
export type ArtifactRun = { conversationId: ObjectId; messageId: ObjectId };

// How many times an update retries when another update of the same artifact
// wins the race (two calls of one step).
const UPDATE_TRIES = 3;

// What a run gives the model of the artifacts: the tools, empty when the
// persona does not enable them.
export interface ArtifactsKit {
  tools: AnyTool[];
}

// What a run writes of the artifacts, for one request: it makes an artifact and
// appends versions to the conversation's own, never to another's. Every write
// carries `ownerId`.
export class ArtifactsRunsService {
  constructor(
    private readonly mongo: Pick<AppMongo, "as" | "db">,
    private readonly viewer: Viewer | null,
    private readonly now: () => Date,
  ) {}

  private get actor() {
    if (!this.viewer) throw new Error("artifacts: a write needs a viewer");
    return this.viewer.id;
  }

  private get items() {
    return this.mongo.as(this.actor).db.artifacts;
  }

  // Makes an artifact with its first version. Refused past 50 per conversation.
  async create(
    run: ArtifactRun,
    input: {
      kind: ArtifactKind;
      title: string;
      language?: string | undefined;
      content: string;
    },
  ): Promise<ArtifactDocument> {
    const issues = [
      ...titleIssues(input.title),
      ...contentIssues(input.content),
    ];
    if (issues.length > 0) throw invalidInput(issues);
    const held = await this.items.count({
      ownerId: this.actor,
      conversationId: run.conversationId,
    });
    if (held >= MAX_ARTIFACTS) throw tooManyArtifacts();
    const created = await this.items.create({
      ownerId: this.actor,
      conversationId: run.conversationId,
      messageId: run.messageId,
      kind: input.kind,
      title: input.title.trim(),
      language: input.language?.trim() || null,
      latest: 1,
      versions: [
        {
          number: 1,
          content: input.content,
          messageId: run.messageId,
          createdAt: this.now(),
        },
      ],
    });
    return this.keepWithinCap(created);
  }

  // The cap is checked after the insert, by rank, as the memory's is: the
  // artifact stays when at most 50 of the conversation's have an id up to its
  // own, and is deleted again when not.
  private async keepWithinCap(created: ArtifactDocument) {
    const rank = await this.items.count({
      ownerId: this.actor,
      conversationId: created.conversationId,
      _id: { $lte: created._id },
    });
    if (rank <= MAX_ARTIFACTS) return created;
    await this.items.delete(created._id);
    throw tooManyArtifacts();
  }

  // Appends a version to an artifact of the run's own conversation. The write
  // is conditional on the last version it read, so two updates of one artifact
  // never take the same number: the loser reads again and retries.
  async update(
    run: ArtifactRun,
    id: string,
    content: string,
  ): Promise<{ artifact: ArtifactDocument; version: number }> {
    const issues = contentIssues(content);
    if (issues.length > 0) throw invalidInput(issues);
    for (let attempt = 0; attempt < UPDATE_TRIES; attempt += 1) {
      const found = isObjectIdString(id)
        ? await this.items.findFirst({
            _id: id,
            ownerId: this.actor,
            conversationId: run.conversationId,
          })
        : undefined;
      if (found === undefined) throw artifactNotFound();
      if (found.latest >= MAX_VERSIONS) throw tooManyVersions();
      const version = found.latest + 1;
      const at = this.now();
      const done = await this.items.raw.findOneAndUpdate(
        {
          _id: found._id,
          ownerId: this.actor,
          conversationId: run.conversationId,
          latest: found.latest,
        },
        {
          $push: {
            versions: {
              number: version,
              content,
              messageId: run.messageId,
              createdAt: at,
            },
          },
          $set: { latest: version, updatedAt: at, updatedBy: this.actor },
        },
        { returnDocument: "after" },
      );
      if (done === null) continue;
      const artifact = await this.items.findFirst({
        _id: found._id,
        ownerId: this.actor,
      });
      if (artifact === undefined) throw artifactNotFound();
      return { artifact, version };
    }
    throw unavailable();
  }

  // The tools of one run: `create_artifact` and `update_artifact`, only when
  // the persona enables artifacts, for a model that calls tools, in the
  // member's own conversation. The tools write for the assistant message
  // `messageId`.
  kit(input: {
    persona: Pick<PersonaDocument, "tools">;
    conversation: Pick<ConversationDocument, "_id" | "ownerId">;
    messageId: ObjectId;
    model: { capabilities: readonly string[] };
  }): ArtifactsKit {
    const { persona, conversation, model } = input;
    if (
      !persona.tools.artifacts ||
      !model.capabilities.includes("tools") ||
      String(conversation.ownerId) !== this.actor
    ) {
      return { tools: [] };
    }
    const run = {
      conversationId: conversation._id,
      messageId: input.messageId,
    };
    return {
      tools: artifactTools({
        create: (artifact) => this.create(run, artifact),
        update: (id, content) => this.update(run, id, content),
      }),
    };
  }
}
