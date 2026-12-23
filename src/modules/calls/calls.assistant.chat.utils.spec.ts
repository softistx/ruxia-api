import { describe, expect, test } from "bun:test";
import { chatSetting, mayAsk, spokenLines } from "./calls.assistant.chat.utils";

const typed = {
  kind: "TEXT" as const,
  personaId: null,
  viewOnce: false,
  deletedAt: null,
};

describe("mayAsk", () => {
  test("takes a member's lasting text only", () => {
    expect(mayAsk(typed)).toBe(true);
    for (const other of [
      { kind: "VOICE" as const },
      { personaId: "p" },
      { viewOnce: true },
      { deletedAt: new Date() },
    ]) {
      expect(mayAsk({ ...typed, ...other })).toBe(false);
    }
  });
});

describe("chatSetting", () => {
  test("names the conversation and who is there", () => {
    const [where] = chatSetting({
      name: "Nova",
      conversation: "G",
      members: ["Ada", "Bob"],
    });
    expect(where).toContain('the group chat "G", between: Ada, Bob.');
    expect(
      chatSetting({ name: "Nova", conversation: null, members: [] })[0],
    ).toContain("a private conversation");
  });
});

test("spoken lines read oldest first, without who refused AI", () => {
  const found = [
    { _id: "3", speakerId: "ada", text: "c" },
    { _id: "2", speakerId: "bob", text: "b" },
    { _id: "1", speakerId: "ada", text: "a" },
  ] as never;
  const input = {
    found,
    askedId: "3",
    ephemeral: false,
    refused: new Set(["bob"]),
    names: new Map([
      ["ada", "Ada"],
      ["bob", "Bob"],
    ]),
    unseal: (_context: string, sealed: string) => sealed,
  };
  expect(spokenLines(input).map((line) => line.body)).toEqual(["a", "c"]);
  // A disappearing conversation gives the question alone.
  expect(
    spokenLines({ ...input, ephemeral: true }).map((line) => line.body),
  ).toEqual(["c"]);
});
