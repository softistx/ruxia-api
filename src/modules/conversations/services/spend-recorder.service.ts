import type { Usage } from "@softistx/ai-core";
import type { AppMongo } from "../../../config/db";
import { isDuplicateKey } from "../../../shared/retry";
import type { ModelDocument } from "../../models";
import { costFor } from "../conversations.utils";
import { spendIncrement } from "../conversations.writes.utils";

// Counts a model call that is not a conversation message (a persona draft) as
// one message of a member's spend, in the ledger the budgets read. The ledger
// belongs to the conversations; other modules reach it through a port. A
// failure is logged without any content and never reaches the member: the
// call already ran.
export class SpendRecorder {
  constructor(
    private readonly mongo: Pick<AppMongo, "db">,
    private readonly warn: (message: string) => void,
    private readonly now: () => Date,
  ) {}

  async record(
    ownerId: string,
    model: Pick<ModelDocument, "_id" | "provider" | "providerModel" | "prices">,
    usage: Usage,
  ): Promise<void> {
    const at = this.now();
    const added = spendIncrement(
      { ownerId, modelId: model._id, createdAt: at },
      {
        usage: { ...usage, webSearches: usage.webSearches ?? 0 },
        cost: costFor(model, usage, this.warn),
      },
      at,
    );
    if (added === null) return;
    // The first message of a month races on the ledger's unique key: the loser
    // writes again, as an increment.
    for (const attempt of [1, 2]) {
      try {
        await this.mongo.db.spend.raw.updateOne(added.filter, added.update, {
          upsert: true,
        });
        return;
      } catch (error) {
        if (attempt === 1 && isDuplicateKey(error)) continue;
        this.warn("spend of a persona draft not recorded");
        return;
      }
    }
  }
}
