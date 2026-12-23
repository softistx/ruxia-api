import { describe, expect, test } from "bun:test";
import { chatSetting, mayAsk } from "./calls.assistant.chat.utils";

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
