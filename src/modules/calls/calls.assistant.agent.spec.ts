import { describe, expect, test } from "bun:test";
import {
  noWavix,
  type WavixPorts,
  WavixUnavailable,
} from "../voice/voice.wavix";
import { wavixAssistant } from "./calls.assistant.agent";

const input = {
  relayRoom: "r-1",
  personaId: "p",
  invitedBy: "m",
  names: ["Iris"],
  language: "fr",
};

function kit(full = false) {
  const minted: unknown[] = [];
  const started: unknown[] = [];
  const stopped: string[] = [];
  const wavix: WavixPorts = {
    ...noWavix,
    brain: "main",
    minter: {
      ...noWavix.minter,
      mint: async (grant) => {
        minted.push(grant);
        return "tok";
      },
    },
    relayUrl: (room) => `https://relay.test/${room}`,
    agent: {
      start: async (body) => {
        // The agent's answer when it has no free session.
        if (full) throw new WavixUnavailable("busy");
        started.push(body);
        return { id: "a-1" };
      },
      stop: async (id) => {
        stopped.push(id);
      },
    },
  };
  return { assistant: wavixAssistant(wavix), minted, started, stopped };
}

describe("wavixAssistant", () => {
  test("joins as the agent, hearing everyone, answering to its name", async () => {
    const k = kit();
    expect(await k.assistant.start(input)).toBe("a-1");
    expect(k.minted).toEqual([
      { sub: "agent", room: "r-1", pubs: ["agent"], subs: ["*"] },
    ]);
    expect(k.started).toEqual([
      {
        token: "tok",
        relay: "https://relay.test/r-1",
        room: "r-1",
        mode: "voice",
        listen: "all",
        brain: "main",
        language: "fr",
        address: { names: ["Iris"], followUpMs: 8000 },
        contextUtterances: 8,
      },
    ]);
  });

  test("has no voice without a name it can be called by", async () => {
    const k = kit();
    expect(await k.assistant.start({ ...input, names: ["I"] })).toBeNull();
    expect(k.started).toEqual([]);
  });

  test("an agent with no free session refuses the start", async () => {
    await expect(kit(true).assistant.start(input)).rejects.toBeInstanceOf(
      WavixUnavailable,
    );
  });

  test("stops its session", async () => {
    const k = kit();
    await k.assistant.stop("a-1");
    expect(k.stopped).toEqual(["a-1"]);
  });
});
