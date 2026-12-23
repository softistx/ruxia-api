import { describe, expect, test } from "bun:test";
import {
  assistantTurnRequest,
  thoughtFilter,
  turnMessages,
} from "./calls.assistant.brain.rules";

describe("assistantTurnRequest", () => {
  test("needs who spoke", () => {
    const body = { session: "s", room: "r-1", turn: 1, text: "Iris ?" };
    expect(assistantTurnRequest.safeParse(body).success).toBe(false);
  });
});

describe("turnMessages", () => {
  test("merges the others' lines and keeps the assistant's answers apart", () => {
    const messages = turnMessages(
      [
        { name: "Ana", text: "Iris ?", answer: "Oui ?" },
        { name: "Bo", text: "Iris", answer: "" },
      ],
      [{ name: "Ana", text: "On part quand" }],
      { name: "Bo", text: "Iris, à quelle heure ?" },
    );
    expect(messages.map((m) => [m.role, m.parts[0]])).toEqual([
      ["user", { type: "text", text: "Ana: Iris ?" }],
      ["assistant", { type: "text", text: "Oui ?" }],
      [
        "user",
        {
          type: "text",
          text: "Bo: Iris\nAna: On part quand\nBo: Iris, à quelle heure ?",
        },
      ],
    ]);
  });
});

describe("thoughtFilter", () => {
  const said = (...chunks: string[]) => {
    const filter = thoughtFilter();
    return chunks.map((c) => filter.push(c)).join("") + filter.end();
  };

  test("never says a thought, even split across pieces", () => {
    expect(said("Oui (", "(se tait", ")", ") bien sûr")).toBe("Oui  bien sûr");
  });

  test("keeps a lone bracket", () => {
    expect(said("a (b) c (")).toBe("a (b) c (");
  });

  test("drops a thought left open", () => {
    expect(said("Bon. ((il hésite")).toBe("Bon. ");
  });
});
