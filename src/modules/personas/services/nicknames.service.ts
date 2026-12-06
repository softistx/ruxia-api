import DataLoader from "dataloader";
import { ObjectId } from "mongodb";
import type { Viewer } from "../../../auth/viewer";
import type { AppMongo } from "../../../config/db";
import { invalidInput } from "../../../shared/errors";
import { nicknameIssues, nicknameOf } from "../personas.rules";
import { firstNameOf } from "../personas.utils";

// What each member calls themselves for a persona (`{{user}}`), for one
// request. The caller decided the persona may be read; a row belongs to one
// (member, persona) pair, so a shared persona gives each member their own.
// The rows outlive a soft-deleted persona: its conversations keep the name.
export class NicknamesService {
  constructor(
    private readonly mongo: Pick<AppMongo, "as" | "db">,
    private readonly viewer: Viewer | null,
    // The viewer's display name, read live from Clavix (members' port); a spec
    // that has no Clavix leaves it out and the viewer's own name stands.
    private readonly displayName?: () => Promise<string>,
  ) {}

  private get memberId() {
    if (!this.viewer) throw new Error("nicknames: an operation needs a viewer");
    return this.viewer.id;
  }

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

  // Sets the nickname, or clears it (blank or null). The caller checked the
  // persona may be read. Answers the nickname kept.
  async set(personaId: string, nickname: string | null | undefined) {
    const issues = nicknameIssues(nickname);
    if (issues.length > 0) throw invalidInput(issues);
    const kept = nicknameOf(nickname);
    const filter = {
      ownerId: this.memberId,
      personaId: new ObjectId(personaId),
    };
    if (kept === null) await this.nicknames.deleteMany(filter);
    else await this.nicknames.upsert(filter, { nickname: kept });
    this.loader.clear(personaId);
    return kept;
  }

  // What `{{user}}` reads in this persona's texts for the member: their
  // nickname for it, else the first name of their display name.
  async userNameFor(personaId: string) {
    const name = this.displayName
      ? await this.displayName()
      : this.viewer?.name;
    return (await this.of(personaId)) ?? (name ? firstNameOf(name) : "User");
  }
}
