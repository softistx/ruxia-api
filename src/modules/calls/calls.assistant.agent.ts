import type { WavixPorts } from "../voice/voice.wavix";
import {
  AGENT_START_TIMEOUT_MS,
  AGENT_STOP_TIMEOUT_MS,
  ASSISTANT_CONTEXT_UTTERANCES,
  ASSISTANT_FOLLOW_UP_MS,
} from "./calls.assistant.rules";
import { AGENT_USER, addressNames } from "./calls.assistant.utils";

// The agent that would let an assistant hear and speak in a relay room.
export interface AssistantAgent {
  // Its session id, or null when it cannot speak here.
  start(input: {
    relayRoom: string;
    personaId: string;
    invitedBy: string;
    // The names that address it, and the language it listens and speaks in.
    names: string[];
    language: string;
  }): Promise<string | null>;
  stop(sessionId: string): Promise<void>;
}

// No voice: the assistant is invited in writing only.
export const noAssistantAgent: AssistantAgent = {
  start: async () => null,
  stop: async () => {},
};

// The voice agent behind Wavix: it listens to everyone in the room, answers
// when it is named and publishes as `agent`. A refusal (no free session, not
// configured) throws; the caller keeps the assistant invited in writing.
export function wavixAssistant(wavix: WavixPorts): AssistantAgent {
  return {
    async start({ relayRoom, names, language }) {
      const spoken = addressNames(names);
      if (spoken.length === 0) return null;
      const token = await wavix.minter.mint({
        sub: AGENT_USER,
        room: relayRoom,
        pubs: [AGENT_USER],
        subs: ["*"],
      });
      const { id } = await wavix.agent.start(
        {
          token,
          relay: wavix.relayUrl(relayRoom),
          room: relayRoom,
          mode: "voice",
          listen: "all",
          brain: wavix.brain,
          language,
          address: { names: spoken, followUpMs: ASSISTANT_FOLLOW_UP_MS },
          contextUtterances: ASSISTANT_CONTEXT_UTTERANCES,
        },
        AbortSignal.timeout(AGENT_START_TIMEOUT_MS),
      );
      return id;
    },
    async stop(sessionId) {
      await wavix.agent.stop(
        sessionId,
        AbortSignal.timeout(AGENT_STOP_TIMEOUT_MS),
      );
    },
  };
}
