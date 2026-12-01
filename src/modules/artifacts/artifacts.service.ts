import { isObjectIdString } from "@softistx/mongo";
import type { Viewer } from "../../auth/viewer";
import type { AppMongo } from "../../config/db";
import { artifactNotFound } from "./artifacts.errors";
import type { ArtifactConversations } from "./artifacts.integrity";
import type { ArtifactDocument } from "./artifacts.model";
import { MAX_ARTIFACTS } from "./artifacts.rules";
import { isConversationMissing } from "./artifacts.utils";

// What a member reads of their artifacts, for one request. Every read carries
// `ownerId` and goes through the member's own live conversation: another
// member's artifact, the admin's included, and one of a deleted conversation
// are `not-found`. Nothing here runs an artifact: it is text.
export class ArtifactsService {
  constructor(
    private readonly mongo: Pick<AppMongo, "as" | "db">,
    private readonly conversations: ArtifactConversations,
    private readonly viewer: Viewer | null,
  ) {}

  private get actor() {
    if (!this.viewer) throw new Error("artifacts: an operation needs a viewer");
    return this.viewer.id;
  }

  private get items() {
    return this.mongo.as(this.actor).db.artifacts;
  }

  // One of the member's artifacts, with its versions.
  async find(id: string): Promise<ArtifactDocument> {
    const found = isObjectIdString(id)
      ? await this.items.findFirst({ _id: id, ownerId: this.actor })
      : undefined;
    if (found === undefined) throw artifactNotFound();
    try {
      await this.conversations.find(String(found.conversationId));
    } catch (error) {
      if (isConversationMissing(error)) throw artifactNotFound();
      throw error;
    }
    return found;
  }

  // The artifacts of one of the member's conversations, oldest first.
  async ofConversation(conversationId: string): Promise<ArtifactDocument[]> {
    const conversation = await this.conversations.find(conversationId);
    return this.items.findMany({
      filter: { ownerId: this.actor, conversationId: conversation._id },
      sort: { createdAt: 1, _id: 1 },
      limit: MAX_ARTIFACTS,
    });
  }
}
