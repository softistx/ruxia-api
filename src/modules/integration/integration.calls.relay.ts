// What the service asks of the relay beyond tokens: end a participant's open
// sessions in a room, so that a person who lost the floor or was removed stops
// at once instead of when their token lapses. The shape is wavix's
// `closeParticipant`: it answers how many sessions it closed, and throws
// (`CloseParticipantError`, with a reason and maybe a status) when the relay
// refuses or cannot be reached. Passed to the service explicitly, never
// defaulted below `createApp`.
export interface RelayAdmin {
  closeParticipant(args: {
    room: string;
    participant: string;
  }): Promise<number>;
}

// Temporary, until the relay can close a participant's sessions: it closes
// nothing and says so, so the call's rules are the same whether it is wired.
export function loggingRelayAdmin(log: (message: string) => void): RelayAdmin {
  return {
    async closeParticipant() {
      log("relay: closing a participant's sessions is not wired");
      return 0;
    },
  };
}
