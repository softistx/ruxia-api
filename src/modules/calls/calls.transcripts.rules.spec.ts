import { describe, expect, test } from "bun:test";
import {
  captionReaders,
  segmentOf,
  speakerIdOf,
  TRANSCRIPT_TEXT_MAX,
  transcriptRoomOf,
} from "./calls.transcripts.rules";

const body = {
  session: "s1",
  room: "c-000000000000000000000001",
  speaker: "u-abc",
  segment: 3,
  language: "fr",
  text: " Bonjour ",
  startMs: 10,
  endMs: 20,
};

describe("segmentOf", () => {
  test("reads a sentence, trimmed, its segment as a string", () => {
    expect(segmentOf(body)).toMatchObject({ segment: "3", text: "Bonjour" });
  });

  test("a session that asked for `auto` leaves the language undetermined", () => {
    expect(segmentOf({ ...body, language: "auto" })).toMatchObject({
      language: "und",
    });
  });

  test("refuses anything else", () => {
    for (const patch of [
      { session: "" },
      { language: "French!" },
      { text: "  " },
      { text: "a".repeat(TRANSCRIPT_TEXT_MAX + 1) },
      { endMs: 9 },
      { startMs: -1 },
      { segment: "3" },
    ]) {
      expect(segmentOf({ ...body, ...patch })).toBeNull();
    }
    expect(segmentOf(undefined)).toBeNull();
  });
});

describe("relay names", () => {
  test("a room is a call or a group call", () => {
    const id = "000000000000000000000001";
    expect(transcriptRoomOf(`c-${id}`)).toEqual({ callType: "CALL", id });
    expect(transcriptRoomOf(`r-${id}`)).toEqual({ callType: "ROOM", id });
    expect(transcriptRoomOf("x-1")).toBeNull();
  });

  test("a speaker is a participant, not a screen", () => {
    expect(speakerIdOf("u-abc")).toBe("abc");
    expect(speakerIdOf("u-abc-screen")).toBeNull();
    expect(speakerIdOf("agent")).toBeNull();
  });

  test("captions go to the participants who turned them on", () => {
    expect(captionReaders(["a", "b"], { b: "fr", c: "en" })).toEqual(["b"]);
    expect(captionReaders(["a"], undefined)).toEqual([]);
  });
});
