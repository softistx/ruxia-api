import type { MintInput, TransportTokens } from "@softistx/wavix-server";

// The live voice agent's server side (Wavix): a relay the browser dials, and an
// agent the API starts for a room. No module here reads the environment: the
// ports are built in `src/config/wavix.ts` and handed down.

// The relay or the agent is not configured, down, or answered nonsense. The
// message never carries what the agent said, nor a token.
export class WavixUnavailable extends Error {
  constructor(reason: string) {
    super(`wavix unavailable: ${reason}`);
    this.name = "WavixUnavailable";
  }
}

// What the agent is told to join a room with (its control API's body).
export type AgentStart = {
  // The agent's own token (never logged).
  token: string;
  // The relay's address for the room, without a token.
  relay: string;
  room: string;
  // The participant whose audio the agent listens to (`u-<id>`).
  user: string;
  // The name the agent knows this app's brain endpoint by.
  brain: string;
  // The language the agent listens and speaks in (`fr`, `en`).
  language: string;
};

// The agent's control API.
export interface AgentControl {
  // Starts an agent in the room; answers the agent session's id.
  start(request: AgentStart, signal: AbortSignal): Promise<{ id: string }>;
  // Stops it. An agent already gone is not an error.
  stop(id: string, signal: AbortSignal): Promise<void>;
}

// What a transcribe-only agent session is told: it listens to the room's
// participants, publishes nothing and sends what it hears to the API's
// transcript route.
export type TranscriptionStart = {
  // The agent's own token (never logged).
  token: string;
  relay: string;
  room: string;
  // Whose audio it transcribes: every participant's.
  listen: "all";
  // The spoken language, or found per speaker.
  language: string;
};

export interface CallTranscriber {
  start(
    request: TranscriptionStart,
    signal: AbortSignal,
  ): Promise<{ id: string }>;
  // Stops it. A session already gone is not an error.
  stop(id: string, signal: AbortSignal): Promise<void>;
}

// The tokens a relay checks.
export interface WavixMinter {
  mint(input: MintInput): Promise<string>;
  mintForTransports(input: MintInput): Promise<TransportTokens>;
}

export type WavixPorts = {
  minter: WavixMinter;
  agent: AgentControl;
  transcriber: CallTranscriber;
  // `https://<relay>/wavix/<app>/<room>`, the address a client dials (and the
  // agent joins) for a room.
  relayUrl(room: string): string;
  // The brain's name on the agent.
  brain: string;
  // How long a token admits a connection, in seconds.
  tokenSeconds: number;
};

const unavailable = () => new WavixUnavailable("not configured");

// No transcribing agent: transcription is unavailable.
export const noTranscriber: CallTranscriber = {
  start: async () => {
    throw unavailable();
  },
  stop: async () => {
    throw unavailable();
  },
};

// No relay, no agent or no key: every call is `voice.errors.unavailable`.
export const noWavix: WavixPorts = {
  minter: {
    mint: async () => {
      throw unavailable();
    },
    mintForTransports: async () => {
      throw unavailable();
    },
  },
  agent: {
    start: async () => {
      throw unavailable();
    },
    stop: async () => {
      throw unavailable();
    },
  },
  transcriber: noTranscriber,
  relayUrl: () => {
    throw unavailable();
  },
  brain: "main",
  tokenSeconds: 60,
};
