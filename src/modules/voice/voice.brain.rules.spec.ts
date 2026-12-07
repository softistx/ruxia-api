import { expect, test } from "bun:test";
import { brainRequest } from "./voice.brain.rules";

const turn = { session: "s", room: "r", turn: 1, language: "fr", text: "Hi" };

test("a turn is read, with or without an interruption", () => {
  expect(brainRequest.safeParse(turn).success).toBe(true);
  expect(
    brainRequest.safeParse({
      ...turn,
      interrupted: { turn: 0, heardText: "Hel" },
    }).success,
  ).toBe(true);
});

test("a body that is not a turn is refused", () => {
  expect(brainRequest.safeParse({ ...turn, turn: -1 }).success).toBe(false);
  expect(
    brainRequest.safeParse({ ...turn, text: "x".repeat(4001) }).success,
  ).toBe(false);
  expect(brainRequest.safeParse({ session: "s" }).success).toBe(false);
  expect(brainRequest.safeParse(null).success).toBe(false);
});
