import { describe, expect, test } from "bun:test";
import { chatTurns } from "./persona-answer.utils";

const line = (from: string, body: string, own = false) => ({ from, body, own });
const turns = (lines: ReturnType<typeof line>[]) =>
  chatTurns(lines).map((m) => [
    m.role,
    m.parts[0]?.type === "text" ? m.parts[0].text : null,
  ]);

describe("chatTurns", () => {
  test("names the others, merges a role's lines and skips empty ones", () => {
    expect(
      turns([
        line("Ana", "Salut"),
        line("Ben", ""),
        line("Ben", "Ça va ?"),
        line("Nova", "Oui", true),
        line("Ana", "Nova ?"),
      ]),
    ).toEqual([
      ["user", "Ana: Salut\nBen: Ça va ?"],
      ["assistant", "Oui"],
      ["user", "Ana: Nova ?"],
    ]);
  });

  test("never starts with the persona, and leaves nothing to answer after it", () => {
    expect(
      turns([line("Nova", "Bonjour", true), line("Ana", "Salut")]),
    ).toEqual([["user", "Ana: Salut"]]);
    expect(
      turns([line("Ana", "Salut"), line("Nova", "Bonjour", true)]),
    ).toEqual([]);
  });
});
