// What the other modules ask of the notices: one event, described by ids. The
// publisher decides whether it becomes a notice (a member who is online, a
// muted conversation and a blocked pair get none) and never throws: a failed
// notice must not fail the action that caused it.
export type NoticeEvent =
  | {
      type: "direct-message";
      to: string;
      from: string;
      conversationId: string;
    }
  | {
      type: "group-message" | "group-mention";
      to: string;
      from: string;
      conversationId: string;
    }
  | {
      type: "cercle-mention";
      to: string;
      from: string;
      conversationId: string;
      cercleId: string;
    }
  | { type: "report-decided"; to: string; from: string; reportId: string }
  | { type: "friend-request"; to: string; from: string }
  | { type: "friend-accepted"; to: string; from: string }
  | { type: "invitation-accepted"; to: string; from: string }
  | {
      type: "call-incoming" | "call-missed";
      to: string;
      from: string;
      callId: string;
      kind: "AUDIO" | "VIDEO";
    }
  | {
      type: "group-call";
      to: string;
      from: string;
      conversationId: string;
      cercleId: string | null;
      callId: string;
    };

// A notice that no longer holds once what it announced is over: a call's
// incoming notice when the call stops ringing (answered, declined, cancelled
// or missed), so that a missed call leaves one notice, not two; a group call's
// once the room ends.
export type NoticeWithdrawal =
  | { type: "call-incoming"; to: string; callId: string }
  | {
      type: "group-call";
      to: string;
      conversationId: string;
      cercleId: string | null;
    };

export interface NoticePort {
  publish: (event: NoticeEvent) => Promise<void>;
  // Removes the notice from the member's centre. It never throws either.
  withdraw: (notice: NoticeWithdrawal) => Promise<void>;
}

// What the notices take of the others, passed explicitly (never defaulted).
export interface NotificationsPorts {
  // The Clavix issuer: with the member's id, the recipient of a notice.
  iss: string;
  now: () => Date;
  log: (message: string) => void;
}
