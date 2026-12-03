import { defineMigration } from "@softistx/mongo/migrations";
import type { ClientSession, Db, Document } from "mongodb";

export const id = "2026-12-20-clavix-subs";

// The user id of the records moves from the janus id to Clavix's `sub`, from
// the mapping the operator's `users:import` printed (`mapping.jsonl`: one JSON
// object per line, `externalId` the old id and `sub` the new one). Its path is
// `CLAVIX_USER_MAPPING_FILE`. Without it, or with a mapping where every `sub`
// is the old id (the import keeps a UUIDv7 janus id: ruxia's case), there is
// nothing to move and the migration changes nothing.
//
// The old id stays in `members.janusId` until the cut-over is confirmed
// (`down` puts it back), and it is what finds the janus account (its password
// and role tuples keep the old id, which no migration rewrites) of a `sub` that
// differs: `clavixViewerOf` (src/config/clavix.ts) reads it.

export interface Pair {
  from: string;
  to: string;
}

// The pairs that move an id, from the lines of a `mapping.jsonl`.
export function pairsOf(text: string): Pair[] {
  const pairs = text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line) as { externalId?: unknown; sub?: unknown })
    .map(({ externalId, sub }) => {
      if (typeof externalId !== "string" || typeof sub !== "string") {
        throw new Error("a mapping line holds no externalId and sub");
      }
      return { from: externalId, to: sub };
    })
    .filter(({ from, to }) => from !== to);
  // No new id may equal another user's old id, or two passes would chain.
  const olds = new Set(pairs.map(({ from }) => from));
  if (pairs.some(({ to }) => olds.has(to))) {
    throw new Error("a sub equals another user's old id: stop");
  }
  return pairs;
}

// The fields that hold a user id, by collection: the documents' owner, the
// actors the library stamps on every write, and the audit log's.
const ACTORS = ["createdBy", "updatedBy", "deletedBy", "archivedBy"];
const OWNED = [
  "artifacts",
  "attachments",
  "chunks",
  "conversationExports",
  "conversations",
  "memoryItems",
  "messages",
  "personaAvatars",
  "personaNicknames",
  "personas",
  "projectDocuments",
  "projects",
  "proposedActions",
  "spend",
  "voiceClips",
];
const OTHERS = [
  "adminSettings",
  "auditLog",
  "budgetAlerts",
  "budgetSettings",
  "mcpServers",
  "memberBudgets",
  "members",
  "models",
  "translations",
];

export const USER_KEYS: readonly (readonly [string, string])[] = [
  ...OWNED.map((name) => [name, "ownerId"] as const),
  ["budgetAlerts", "memberId"],
  ["auditLog", "actorId"],
  ["auditLog", "targetId"],
  ["translations", "retiredBy"],
  ...[...OWNED, ...OTHERS].flatMap((name) =>
    ACTORS.map((field) => [name, field] as const),
  ),
];

// Documents whose `_id` is the user id: a new document is written under the
// new id, then the old one goes (an `_id` cannot be updated).
const ID_KEYED = ["members", "memberBudgets"];

const chunks = <T>(items: readonly T[], size: number) =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, i) =>
    items.slice(i * size, (i + 1) * size),
  );

// Rewrites every user-keyed field from `from` to `to` (each pair's old id is
// matched, so a second run finds nothing). Returns how many documents moved.
export async function rekeyUsers(
  db: Db,
  pairs: readonly Pair[],
  session?: ClientSession,
) {
  if (pairs.length === 0) return 0;
  const options = session === undefined ? {} : { session };
  const write = { ...options, bypassDocumentValidation: true };
  const target = new Map(pairs.map(({ from, to }) => [from, to]));
  let moved = 0;

  for (const [collection, field] of USER_KEYS) {
    const col = db.collection(collection);
    for (const olds of chunks([...target.keys()], 500)) {
      const found = await col
        .find(
          { [field]: { $in: olds } },
          { ...options, projection: { [field]: 1 } },
        )
        .toArray();
      if (found.length === 0) continue;
      await col.bulkWrite(
        found.map((doc) => ({
          updateOne: {
            filter: { _id: doc["_id"] },
            update: { $set: { [field]: target.get(doc[field] as string) } },
          },
        })),
        write,
      );
      moved += found.length;
    }
  }

  // The reactions of a message name their user.
  const messages = db.collection("messages");
  const reacted = await messages
    .find({ "reactions.userId": { $in: [...target.keys()] } }, options)
    .toArray();
  if (reacted.length > 0) {
    await messages.bulkWrite(
      reacted.map((doc) => ({
        updateOne: {
          filter: { _id: doc["_id"] },
          update: {
            $set: {
              reactions: (doc["reactions"] as Document[]).map((reaction) => ({
                ...reaction,
                userId: target.get(reaction["userId"]) ?? reaction["userId"],
              })),
            },
          },
        },
      })),
      write,
    );
    moved += reacted.length;
  }

  for (const collection of ID_KEYED) {
    const col = db.collection(collection);
    for (const olds of chunks([...target.keys()], 500)) {
      const found = await col
        .find({ _id: { $in: olds as never[] } }, options)
        .toArray();
      for (const doc of found) {
        const next = {
          ...doc,
          _id: target.get(doc["_id"] as unknown as string),
          ...(collection === "members" && { janusId: doc["_id"] }),
        };
        await col.insertOne(next as never, write);
        await col.deleteOne({ _id: doc["_id"] }, options);
        moved += 1;
      }
    }
  }
  return moved;
}

// Moves the ids of the mapping at `CLAVIX_USER_MAPPING_FILE`; without it, or
// with nothing that moves, nothing happens. `forward` false is the rollback.
async function run(
  db: Db,
  session: ClientSession | undefined,
  forward: boolean,
) {
  const path = Bun.env["CLAVIX_USER_MAPPING_FILE"]?.trim();
  if (!path) return;
  const pairs = pairsOf(await Bun.file(path).text());
  if (pairs.length === 0) return;
  await rekeyUsers(
    db,
    forward ? pairs : pairs.map(({ from, to }) => ({ from: to, to: from })),
    session,
  );
}

export const clavixSubs = defineMigration({
  id,
  async up({ db, session }) {
    await run(db, session, true);
  },
  // The rollback maps the subs back to the old ids, from the same file.
  async down({ db, session }) {
    await run(db, session, false);
  },
});
