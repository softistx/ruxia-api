import { describe, expect, test } from "bun:test";
import { ObjectId } from "mongodb";
import { type Held, liveAssistant, type Turns } from "./calls.assistant.live";
import { ASSISTANT_TURNS_MAX } from "./calls.assistant.rules";

const held = (over: Partial<Held> = {}): Held => ({
  _id: new ObjectId(),
  assistantPersonaId: "persona",
  assistantBy: "host",
  ...over,
});

const kit = (matched = 1, found: unknown = {}) => {
  const updates: unknown[][] = [];
  const finds: unknown[] = [];
  const turns: Turns = {
    updateOne: async (filter, update) => {
      updates.push([filter, update]);
      return { matchedCount: matched };
    },
    findOne: async (filter) => {
      finds.push(filter);
      return found;
    },
  };
  return { turns, updates, finds };
};

describe("liveAssistant", () => {
  test("is nothing without a document, a persona or an inviter", () => {
    const { turns } = kit();
    expect(liveAssistant(turns, "OPEN", undefined)).toBeNull();
    expect(
      liveAssistant(turns, "OPEN", held({ assistantPersonaId: null })),
    ).toBeNull();
    expect(
      liveAssistant(turns, "OPEN", held({ assistantBy: null })),
    ).toBeNull();
  });

  test("is nothing once writing is off", () => {
    const { turns } = kit();
    const doc = held({ assistantWrites: false });
    expect(liveAssistant(turns, "ACTIVE", doc)).toBeNull();
  });

  test("names the persona and its inviter", () => {
    const { turns } = kit();
    const live = liveAssistant(turns, "OPEN", held());
    expect(live?.personaId).toBe("persona");
    expect(live?.invitedBy).toBe("host");
  });

  test("claims one turn under the cap while it is still there", async () => {
    const { turns, updates } = kit();
    const doc = held();
    expect(await liveAssistant(turns, "ACTIVE", doc)?.claim()).toBeTrue();
    expect(updates).toEqual([
      [
        {
          _id: doc._id,
          state: "ACTIVE",
          assistantPersonaId: "persona",
          assistantBy: "host",
          assistantWrites: true,
          assistantTurns: { $lt: ASSISTANT_TURNS_MAX },
        },
        { $inc: { assistantTurns: 1 } },
      ],
    ]);
  });

  test("refuses the claim when nothing matches", async () => {
    const { turns } = kit(0);
    expect(await liveAssistant(turns, "OPEN", held())?.claim()).toBeFalse();
  });

  test("says whether the same invitation is still there", async () => {
    const present = kit();
    const doc = held();
    expect(
      await liveAssistant(present.turns, "OPEN", doc)?.stillThere(),
    ).toBeTrue();
    expect(present.finds).toEqual([
      {
        _id: doc._id,
        state: "OPEN",
        assistantPersonaId: "persona",
        assistantBy: "host",
        assistantWrites: true,
      },
    ]);
    const gone = kit(1, null);
    expect(
      await liveAssistant(gone.turns, "OPEN", held())?.stillThere(),
    ).toBeFalse();
  });
});
