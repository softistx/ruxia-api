import { describe, expect, test } from "bun:test";
import { ObjectId } from "mongodb";
import type { Viewer } from "../../auth/viewer";
import { Throttled } from "../../limits/ports";
import { VOICE_SESSION_SECONDS } from "./voice.rules";
import { VoiceSessionsService } from "./voice.sessions.service";
import {
  type AgentStart,
  noWavix,
  type WavixPorts,
  WavixUnavailable,
} from "./voice.wavix";

const viewer = { id: "u1", locale: "fr" } as Viewer;
const conversationId = new ObjectId();
const room = `conversation-${conversationId}`;
const t0 = new Date("2026-12-06T12:00:00Z");

type Row = {
  room: string;
  ownerId: string;
  agentSessionId: string;
  startedAt: Date;
  expiresAt: Date;
  voice: string | null;
  language: string;
  conversationId: string;
};

const serviceOf = (
  ports: ConstructorParameters<typeof VoiceSessionsService>[0],
  who: Viewer,
) => new VoiceSessionsService(ports, who, new AbortController().signal);

function kit(
  options: {
    owned?: boolean;
    throttled?: boolean;
    voiceId?: string | null;
    down?: boolean;
    now?: () => Date;
  } = {},
) {
  const rows = new Map<string, Row>();
  const started: AgentStart[] = [];
  const stopped: string[] = [];
  const minted: {
    sub: string;
    room: string;
    pubs: string[];
    subs: string[];
  }[] = [];
  let next = 0;
  const wavix: WavixPorts = {
    ...noWavix,
    minter: {
      mint: async (input) => {
        minted.push(input);
        return `agent-token-${minted.length}`;
      },
      mintForTransports: async (input) => {
        minted.push(input);
        return { webtransport: "wt-token", websocket: "ws-token" };
      },
    },
    agent: {
      start: async (request) => {
        if (options.down) throw new WavixUnavailable("down");
        started.push(request);
        next += 1;
        return { id: `agent-${next}` };
      },
      stop: async (id) => {
        stopped.push(id);
      },
    },
    relayUrl: (r) => `https://relay.test/wavix/ruxia/${r}`,
    brain: "main",
  };
  const mongo = {
    db: {
      voiceSessions: {
        findFirst: async (filter: { room: string }) =>
          rows.get(filter.room) ?? null,
      },
    },
    as: () => ({
      db: {
        voiceSessions: {
          upsert: async (filter: { room: string }, row: Row) => {
            rows.set(filter.room, row);
          },
        },
      },
    }),
  };
  const asked: string[] = [];
  const ports = {
    conversations: {
      find: async (id: string) => {
        asked.push(id);
        if (options.owned === false) throw new Error("not found");
        return { _id: conversationId, personaId: new ObjectId() } as never;
      },
      personaOf: async () =>
        options.voiceId === undefined
          ? null
          : ({ voiceId: options.voiceId } as never),
    },
    wavix,
    throttle: {
      voiceSessions: () => async () => {
        if (options.throttled) throw new Throttled("voice-sessions", 7);
      },
    },
    mongo: mongo as never,
    now: options.now ?? (() => t0),
  };
  const service = serviceOf(ports, viewer);
  return { service, ports, rows, started, stopped, minted, asked };
}

describe("VoiceSessionsService.start", () => {
  test("starts the agent for the room and answers what the browser dials", async () => {
    const { service, rows, started, minted } = kit({ voiceId: "fr-a" });
    const session = await service.start(String(conversationId), false);
    expect(session).toEqual({
      room,
      url: `https://relay.test/wavix/ruxia/${room}`,
      token: { webtransport: "wt-token", websocket: "ws-token" },
      user: "u-u1",
      expiresAt: new Date(t0.getTime() + VOICE_SESSION_SECONDS * 1000),
    });
    expect(started).toEqual([
      {
        token: "agent-token-1",
        relay: `https://relay.test/wavix/ruxia/${room}`,
        room,
        user: "u-u1",
        brain: "main",
        language: "fr",
      },
    ]);
    // The agent listens to the member and speaks to them; the member the
    // reverse, and only on their own broadcast.
    expect(minted).toEqual([
      { sub: "agent", room, pubs: ["agent"], subs: ["u-u1"] },
      { sub: "u-u1", room, pubs: ["u-u1"], subs: ["agent"] },
    ]);
    expect(rows.get(room)).toMatchObject({
      conversationId: String(conversationId),
      ownerId: "u1",
      room,
      agentSessionId: "agent-1",
      language: "fr",
      voice: "fr-a",
      startedAt: t0,
    });
  });

  test("the agent speaks the member's language, the voice is null without a persona voice", async () => {
    const { ports, started, rows } = kit();
    const english = serviceOf(ports, { id: "u1", locale: "en" } as Viewer);
    await english.start(String(conversationId), false);
    expect(started[0]?.language).toBe("en");
    expect(rows.get(room)?.voice).toBeNull();
  });

  test("a reconnect keeps the running agent and only mints new tokens", async () => {
    const { service, started, stopped, rows } = kit();
    await service.start(String(conversationId), false);
    const later = rows.get(room);
    const again = await service.start(String(conversationId), true);
    expect(started).toHaveLength(1);
    expect(stopped).toEqual([]);
    expect(again.token).toEqual({
      webtransport: "wt-token",
      websocket: "ws-token",
    });
    // The relay caps the session from its start: a reconnect keeps the end.
    expect(again.expiresAt).toEqual(later?.expiresAt as Date);
  });

  test("a fresh start stops the room's agent first, so a room never holds two", async () => {
    const { service, started, stopped, rows } = kit();
    await service.start(String(conversationId), false);
    await service.start(String(conversationId), false);
    expect(stopped).toEqual(["agent-1"]);
    expect(started).toHaveLength(2);
    expect(rows.get(room)?.agentSessionId).toBe("agent-2");
  });

  test("a reconnect with no live agent on record starts one", async () => {
    const { service, started } = kit();
    await service.start(String(conversationId), true);
    expect(started).toHaveLength(1);
  });

  test("a conversation the member does not own is refused before anything is started", async () => {
    const { service, started, minted } = kit({ owned: false });
    await expect(service.start("nope", false)).rejects.toThrow("not found");
    expect(started).toEqual([]);
    expect(minted).toEqual([]);
  });

  test("past the limit it is 429 and nothing is read or started", async () => {
    const { service, asked, started } = kit({ throttled: true });
    await expect(
      service.start(String(conversationId), false),
    ).rejects.toMatchObject({
      extensions: { code: "voice.errors.too-many-sessions" },
    });
    expect(asked).toEqual([]);
    expect(started).toEqual([]);
  });

  test("an agent that is down is voice.errors.unavailable and no record is written", async () => {
    const { service, rows } = kit({ down: true });
    await expect(
      service.start(String(conversationId), false),
    ).rejects.toMatchObject({
      extensions: { code: "voice.errors.unavailable" },
    });
    expect(rows.size).toBe(0);
  });

  test("no relay, key or agent configured is voice.errors.unavailable", async () => {
    const { ports } = kit();
    const unconfigured = serviceOf({ ...ports, wavix: noWavix }, viewer);
    await expect(
      unconfigured.start(String(conversationId), false),
    ).rejects.toMatchObject({
      extensions: { code: "voice.errors.unavailable" },
    });
  });
});
