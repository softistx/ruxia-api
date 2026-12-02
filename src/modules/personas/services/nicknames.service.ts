import DataLoader from "dataloader";
import { ObjectId } from "mongodb";
import type { AppMongo } from "../../../config/db";

// What each member calls themselves for a persona (`{{user}}`), for one
// request. The caller decided the persona may be read; a row belongs to one
// (member, persona) pair, so a shared persona gives each member their own.
export class NicknamesService {
  constructor(
    private readonly mongo: Pick<AppMongo, "as" | "db">,
    private readonly memberId: string,
  ) {}

  private get nicknames() {
    return this.mongo.as(this.memberId).db.personaNicknames;
  }

  // The member's nicknames for these personas, one read per batch.
  private readonly loader = new DataLoader(
    async (personaIds: readonly string[]) => {
      const found = await this.nicknames.findMany({
        filter: {
          ownerId: this.memberId,
          personaId: { $in: personaIds.map((id) => new ObjectId(id)) },
        },
      });
      const byPersona = new Map(
        found.map((row) => [String(row.personaId), row.nickname]),
      );
      return personaIds.map((id) => byPersona.get(id) ?? null);
    },
  );

  // The member's nickname for the persona, null when none.
  of(personaId: string): Promise<string | null> {
    return this.loader.load(personaId);
  }

  // Sets the nickname (already trimmed), or clears it with null.
  async set(personaId: string, nickname: string | null) {
    const filter = {
      ownerId: this.memberId,
      personaId: new ObjectId(personaId),
    };
    if (nickname === null) await this.nicknames.deleteMany(filter);
    else await this.nicknames.upsert(filter, { nickname });
    this.loader.clear(personaId);
    return nickname;
  }

  // Every member's nickname for a persona goes with it (its owner deleted it).
  async forgetAll(personaId: string) {
    await this.nicknames.deleteMany({ personaId: new ObjectId(personaId) });
  }
}
