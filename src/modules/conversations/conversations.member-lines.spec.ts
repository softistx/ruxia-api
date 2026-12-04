import { describe, expect, test } from "bun:test";
import type { ModelEvent } from "@softistx/ai-core";
import {
  roleplayLinesOf,
  streamRoleplayLines,
} from "./conversations.member-lines";

async function* deltas(...texts: string[]): AsyncIterable<ModelEvent> {
  for (const text of texts) yield { type: "text-delta", text };
}

const collect = async (events: AsyncIterable<ModelEvent>) => {
  let text = "";
  for await (const event of events)
    if (event.type === "text-delta") text += event.text;
  return text;
};

const names = { user: "Steve", char: "Sophie" };

// The same text set right whole and streamed in small chunks.
async function both(text: string) {
  const whole = roleplayLinesOf(text, names);
  const chunks = text.match(/.{1,3}/gs) ?? [];
  const streamed = await collect(streamRoleplayLines(deltas(...chunks), names));
  expect(streamed).toBe(whole);
  return whole;
}

describe("roleplay lines", () => {
  test("lines written as the member are dropped", async () => {
    const reply =
      "**Steve :** Bonsoir !\n\n*Sophie sourit.*\n\nBonsoir.\n\n**steve:** Je m'appelle Steve.\n\nEnchantée.";
    expect(await both(reply)).toBe(
      "*Sophie sourit.*\n\nBonsoir.\n\nEnchantée.",
    );
  });

  test("the character's own marker goes, alone on its line or before the speech", async () => {
    expect(await both("**Sophie :**\nBonsoir, toi.")).toBe("Bonsoir, toi.");
    expect(await both("*Elle sourit.*\n\n**Sophie :** Viens.")).toBe(
      "*Elle sourit.*\n\nViens.",
    );
  });

  test("a bare narration line is put between asterisks", async () => {
    const reply =
      "Elle respire profondément, sentant l'air frais.\n\nTu es en retard.\n\nSophie s'approche. ";
    expect(await both(reply)).toBe(
      "*Elle respire profondément, sentant l'air frais.*\n\nTu es en retard.\n\n*Sophie s'approche.*",
    );
  });

  test("the observed reply comes out in the convention", async () => {
    const reply =
      "**Sophie :**\n\nElle respire profondément.\n\nTu m'as fait attendre.";
    expect(await both(reply)).toBe(
      "*Elle respire profondément.*\n\nTu m'as fait attendre.",
    );
  });

  test("speech, narration already starred and another speaker's marker stay", async () => {
    const text =
      "*Elle sourit.* Salut.\n**Léa :** Salut.\n**Ste**ph est là.\nIl… non, rien.";
    expect(await both(text)).toBe(text);
  });

  test("no names, nothing changed but narration openings", () => {
    const text = "**Steve :** Bonsoir !\nBonsoir.";
    expect(roleplayLinesOf(text, { user: " ", char: " " })).toBe(text);
  });

  test("the same name for both keeps the member rule only", () => {
    expect(
      roleplayLinesOf("**Sam :** Salut\nSam rit.", {
        user: "Sam",
        char: "Sam",
      }),
    ).toBe("Sam rit.");
  });
});
