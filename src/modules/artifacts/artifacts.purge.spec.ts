import { describe, expect, test } from "bun:test";
import { ObjectId } from "mongodb";
import { appMongo } from "../../config/db";
import { ArtifactsPurge } from "./artifacts.purge";

describe("ArtifactsPurge", () => {
  test("deletes the artifacts of one conversation only", async () => {
    const gone = new ObjectId();
    const kept = new ObjectId();
    const doc = (conversationId: ObjectId) => ({
      _id: new ObjectId(),
      ownerId: "0190a000-0000-7000-8000-000000000001",
      conversationId,
      messageId: new ObjectId(),
      kind: "html",
      title: "x",
      language: null,
      latest: 1,
      versions: [
        {
          number: 1,
          content: "x",
          messageId: new ObjectId(),
          createdAt: new Date(),
        },
      ],
      createdAt: new Date(),
      updatedAt: new Date(),
      createdBy: "0190a000-0000-7000-8000-000000000001",
      updatedBy: "0190a000-0000-7000-8000-000000000001",
      deletedBy: null,
    });
    await appMongo.db.artifacts.raw.insertMany([
      doc(gone),
      doc(gone),
      doc(kept),
    ] as never);
    await new ArtifactsPurge(appMongo).ofConversation(gone);
    expect(
      await appMongo.db.artifacts.raw.countDocuments({ conversationId: gone }),
    ).toBe(0);
    expect(
      await appMongo.db.artifacts.raw.countDocuments({ conversationId: kept }),
    ).toBe(1);
  });
});
