import {
  CloseParticipantError,
  type Minter,
  closeParticipant as wavixClose,
} from "@softistx/wavix-server";

// What the service asks of the relay beyond tokens: end a participant's open
// sessions in a room, so that a person who lost the floor or was removed stops
// at once instead of when their token lapses. It answers how many sessions it
// closed. Passed to the service explicitly, never defaulted below `createApp`.
export interface RelayAdmin {
  closeParticipant(args: {
    room: string;
    participant: string;
  }): Promise<number>;
}

// The server's adapter: wavix's `closeParticipant` against the relay's
// operations listener (`WAVIX_RELAY_ADMIN_URL`), with an admin token the
// minter signs. A refusal or an unreachable relay is logged (the reason and
// status only, no token) and counts as no session closed, never thrown: the
// person's token lapses on its own.
export function relayAdminOf(ports: {
  minter: Pick<Minter, "mintAdmin">;
  relayUrl: string;
  log: (message: string) => void;
  // wavix's `closeParticipant`, replaced by a spec.
  close?: typeof wavixClose;
}): RelayAdmin {
  const close = ports.close ?? wavixClose;
  return {
    async closeParticipant({ room, participant }) {
      try {
        return await close({
          minter: ports.minter,
          relayUrl: ports.relayUrl,
          room,
          participant,
        });
      } catch (error) {
        ports.log(
          error instanceof CloseParticipantError
            ? `relay: sessions not closed (${error.reason}${error.status ? ` ${error.status}` : ""})`
            : "relay: sessions not closed (unexpected error)",
        );
        return 0;
      }
    },
  };
}

// Used while `WAVIX_RELAY_ADMIN_URL` is unset: it closes nothing and says so,
// so the call's rules are the same whether the relay's listener is wired.
export function loggingRelayAdmin(log: (message: string) => void): RelayAdmin {
  return {
    async closeParticipant() {
      log("relay: closing a participant's sessions is not configured");
      return 0;
    },
  };
}
