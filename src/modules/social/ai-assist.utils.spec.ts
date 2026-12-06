import { describe, expect, test } from "bun:test";
import { leftOut, promptLine, textOf } from "./ai-assist.utils";
import type { DirectMessageDocument } from "./models";

const unseal = (id: string, sealed: string) =>
  sealed.startsWith(`${id}|`) ? sealed.slice(id.length + 1) : null;
const message = (over: Partial<DirectMessageDocument>) =>
  ({
    _id: "m1",
    kind: "TEXT",
    body: "m1|hello",
    transcript: null,
    deletedAt: null,
    senderId: "bob",
    personaId: null,
    ...over,
  }) as unknown as DirectMessageDocument;

describe("textOf", () => {
  test("reads a text, a transcript, and nothing of a deleted message", () => {
    expect(textOf(message({}), unseal)).toBe("hello");
    expect(
      textOf(
        message({ kind: "VOICE", body: "", transcript: "m1:t|salut" }),
        unseal,
      ),
    ).toBe("salut");
    expect(textOf(message({ kind: "VOICE", body: "" }), unseal)).toBe("");
    expect(textOf(message({ deletedAt: new Date() }), unseal)).toBe("");
  });
});

describe("promptLine and leftOut", () => {
  test("puts the text on one line and marks a mention", () => {
    expect(
      promptLine({ id: "m1", name: "Bob", text: "a\nb", mentionsReader: true }),
    ).toBe("[m1] Bob: a b [mentions you]");
  });
  test("leaves out an opted-out sender, never a persona's message, and the excluded", () => {
    const out = new Set(["bob"]);
    const none = () => false;
    expect(leftOut(message({}), out, none)).toBe(true);
    expect(leftOut(message({ personaId: "p" }), out, none)).toBe(false);
    expect(leftOut(message({ senderId: "cy" }), out, none)).toBe(false);
    expect(leftOut(message({ senderId: "cy" }), out, () => true)).toBe(true);
  });
});
