import { defineMigration } from "@softistx/mongo/migrations";

export const id = "2026-12-09-personas-description";

// The fields a persona's description absorbs, in the order they are written
// into it, with the label each gets (`personality` held the free instructions).
const absorbed = [
  ["role", "Role"],
  ["traits", "Traits"],
  ["interests", "Interests"],
  ["story", "Story"],
  ["speakingStyle", "Speaking style"],
  ["pronouns", "Pronouns"],
  ["personality", "Instructions"],
] as const;

type OldPersona = { description?: unknown } & Record<string, unknown>;

// One paragraph per field that holds something: "Label: text", a list joined
// by commas; empty fields are skipped.
const paragraphOf = (label: string, value: unknown) => {
  const text = Array.isArray(value)
    ? value
        .map((word) => String(word).trim())
        .filter(Boolean)
        .join(", ")
    : typeof value === "string"
      ? value.trim()
      : "";
  return text === "" ? null : `${label}: ${text}`;
};

// The description after the merge: what it already held, then the paragraphs.
export function mergedDescription(persona: OldPersona) {
  const existing =
    typeof persona.description === "string" ? persona.description.trim() : "";
  const paragraphs = absorbed
    .map(([field, label]) => paragraphOf(label, persona[field]))
    .filter((paragraph): paragraph is string => paragraph !== null);
  return [existing, ...paragraphs].filter(Boolean).join("\n\n");
}

const old = Object.fromEntries(absorbed.map(([field]) => [field, ""]));

// Merges each persona's structured profile and instructions into its one
// `description`, then removes the old fields. A document with none of them is
// not touched, so a second run changes nothing. `scenario` starts empty.
export const personasDescription = defineMigration({
  id,
  async up({ db, session }) {
    const options = session === undefined ? {} : { session };
    const personas = db.collection("personas");
    const found = await personas
      .find(
        { $or: absorbed.map(([field]) => ({ [field]: { $exists: true } })) },
        options,
      )
      .toArray();
    if (found.length > 0) {
      await personas.bulkWrite(
        found.map((persona) => ({
          updateOne: {
            filter: { _id: persona._id },
            update: {
              $set: { description: mergedDescription(persona as OldPersona) },
              $unset: old,
            },
          },
        })),
        // Old-shape documents no longer pass the new validator.
        { ...options, bypassDocumentValidation: true },
      );
    }
    await personas.updateMany(
      { scenario: { $exists: false } },
      { $set: { scenario: "" } },
      { ...options, bypassDocumentValidation: true },
    );
  },
  // The merged text is the data now: it stays, the old fields are not rebuilt.
  async down() {},
});
