import { describe, expect, test } from "bun:test";
import { participantKey } from "./integration.calls.rules";
import {
  cleanText,
  normalConversationParticipants,
  PURGE_GRACE_MS,
  participantOf,
  purgeCutoff,
  retentionCutoff,
} from "./integration.messages.rules";

const person = (sub: string, role = "patient") => ({
  iss: "https://id.example",
  sub,
  displayName: `Person ${sub}`,
  role,
});

describe("participants", () => {
  test("2 to 50 distinct named people get a derived key and no read yet", () => {
    const stored = normalConversationParticipants([person("a"), person("b")]);
    expect(stored?.map((p) => p.key)).toEqual([
      participantKey("https://id.example", "a"),
      participantKey("https://id.example", "b"),
    ]);
    expect(stored?.[0]).toMatchObject({ readSeq: 0, readAt: null });
  });

  test("too few, too many, repeated, or without a name or role are refused", () => {
    expect(normalConversationParticipants([person("a")])).toBeNull();
    expect(
      normalConversationParticipants(
        Array.from({ length: 51 }, (_, i) => person(`p${i}`)),
      ),
    ).toBeNull();
    expect(
      normalConversationParticipants([person("a"), person("a")]),
    ).toBeNull();
    expect(
      normalConversationParticipants([
        person("a"),
        { ...person("b"), displayName: "  " },
      ]),
    ).toBeNull();
    expect(
      normalConversationParticipants([person("a"), person("b", " ")]),
    ).toBeNull();
  });

  test("a participant is found by key", () => {
    const participants = normalConversationParticipants([
      person("a"),
      person("b"),
    ]) as NonNullable<ReturnType<typeof normalConversationParticipants>>;
    expect(
      participantOf(
        { participants },
        participantKey("https://id.example", "b"),
      ),
    ).toBeDefined();
    expect(participantOf({ participants }, "p-none")).toBeUndefined();
  });
});

describe("text and dates", () => {
  test("a text is trimmed and never blank", () => {
    expect(cleanText("  hello ")).toBe("hello");
    expect(cleanText(" \n\t ")).toBeNull();
  });

  test("the cut-offs count back from now", () => {
    const now = new Date("2027-02-01T00:00:00Z");
    expect(retentionCutoff(now, 30).toISOString()).toBe(
      "2027-01-02T00:00:00.000Z",
    );
    expect(purgeCutoff(now).getTime()).toBe(now.getTime() - PURGE_GRACE_MS);
  });
});
