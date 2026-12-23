import { describe, expect, test } from "bun:test";
import { stopTranscriber } from "./calls.transcription.utils";

describe("stopTranscriber", () => {
  test("stops the session, and nothing without one", async () => {
    const stopped: string[] = [];
    const transcriber = {
      stop: async (id: string) => void stopped.push(id),
    };
    await stopTranscriber(transcriber, null);
    await stopTranscriber(transcriber, "s1");
    expect(stopped).toEqual(["s1"]);
  });

  test("never throws", async () => {
    const stop = async () => {
      throw new Error("down");
    };
    await expect(stopTranscriber({ stop }, "s1")).resolves.toBeUndefined();
  });
});
