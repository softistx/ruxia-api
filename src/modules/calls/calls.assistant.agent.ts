// The agent that would let an assistant hear and speak in a relay room.
export interface AssistantAgent {
  // Its session id, or null when it cannot speak here.
  start(input: {
    relayRoom: string;
    personaId: string;
    invitedBy: string;
  }): Promise<string | null>;
  stop(sessionId: string): Promise<void>;
}

// No voice: the assistant is invited in writing only.
export const noAssistantAgent: AssistantAgent = {
  start: async () => null,
  stop: async () => {},
};
