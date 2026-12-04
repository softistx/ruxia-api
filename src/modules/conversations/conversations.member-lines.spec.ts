import { describe, expect, test } from "bun:test";
import type { ModelEvent } from "@softistx/ai-core";
import {
  streamWithoutMemberLines,
  withoutMemberLines,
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

const reply =
  "**Steve :** Bonsoir !\n\n*Sophie sourit.*\n\nBonsoir.\n\n**steve:** Je m'appelle Steve.\n\nEnchantée.";

describe("member lines", () => {
  test("a finished text loses the lines written as the member", () => {
    expect(withoutMemberLines(reply, "Steve")).toBe(
      "*Sophie sourit.*\n\nBonsoir.\n\nEnchantée.",
    );
  });

  test("the stream drops them too, whatever the chunking", async () => {
    const chunks = reply.match(/.{1,3}/gs) ?? [];
    expect(
      await collect(streamWithoutMemberLines(deltas(...chunks), "Steve")),
    ).toBe("*Sophie sourit.*\n\nBonsoir.\n\nEnchantée.");
  });

  test("another character's marker and plain bold stay", async () => {
    const text = "**Léa :** Salut.\n**Ste**ph est là.";
    expect(withoutMemberLines(text, "Steve")).toBe(text);
    expect(await collect(streamWithoutMemberLines(deltas(text), "Steve"))).toBe(
      text,
    );
  });

  test("no name, nothing filtered", () => {
    expect(withoutMemberLines(reply, " ")).toBe(reply);
  });
});
