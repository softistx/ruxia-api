import type { Viewer } from "../../auth/viewer";
import type { AppMongo } from "../../config/db";
import type { Throttle } from "../../limits/throttle";
import type { ConversationsService } from "../conversations";
import { limitedSession, voiceUnavailable } from "./voice.errors";
import {
  familyOf,
  participantOf,
  roomOf,
  VOICE_SESSION_SECONDS,
} from "./voice.rules";
import { type WavixPorts, WavixUnavailable } from "./voice.wavix";

// What a started voice session hands the browser: where to dial, one token per
// transport (WebTransport and WebSocket race), the participant id and when the
// session ends.
export type VoiceSession = {
  room: string;
  url: string;
  token: { webtransport: string; websocket: string };
  user: string;
  expiresAt: Date;
};

// The live voice session of a conversation, for one request: the signed-in
// member's own conversation, one agent per room.
export class VoiceSessionsService {
  constructor(
    private readonly ports: {
      conversations: Pick<ConversationsService, "find" | "personaOf">;
      wavix: WavixPorts;
      throttle: Pick<Throttle, "voiceSessions">;
      mongo: Pick<AppMongo, "as" | "db">;
      now: () => Date;
    },
    private readonly viewer: Viewer | null,
    private readonly signal: AbortSignal,
  ) {}

  private get actor() {
    if (!this.viewer) throw new Error("voice sessions: needs a viewer");
    return this.viewer;
  }

  // Starts the agent of `conversationId`'s room, or, with `reconnect`, keeps
  // the one still running and only mints new tokens. A fresh start stops the
  // agent the room had, so a room never holds two. Refusals, in order: 429
  // `voice.errors.too-many-sessions`; 404 `conversations.errors.not-found`
  // (unknown, deleted or another member's, the admin's included); 503
  // `voice.errors.unavailable` (no relay, key or agent, or the agent did not
  // answer).
  async start(
    conversationId: string,
    reconnect: boolean,
  ): Promise<VoiceSession> {
    const viewer = this.actor;
    await limitedSession(this.ports.throttle.voiceSessions(viewer.id));
    const conversation = await this.ports.conversations.find(conversationId);
    const persona = await this.ports.conversations.personaOf(conversation);
    const { wavix, mongo } = this.ports;
    const now = this.ports.now();
    const room = roomOf(String(conversation._id));
    const user = participantOf(viewer.id);
    const language = familyOf(viewer.locale) === "en" ? "en" : "fr";
    try {
      const known = await mongo.db.voiceSessions.findFirst({
        room,
        ownerId: viewer.id,
        expiresAt: { $gt: now },
      });
      let agentSessionId = reconnect ? known?.agentSessionId : undefined;
      let startedAt = known?.startedAt ?? now;
      if (agentSessionId === undefined) {
        if (known !== null && known !== undefined) {
          // An agent that already left is not an error.
          await wavix.agent.stop(known.agentSessionId, this.signal);
        }
        const agentToken = await wavix.minter.mint({
          sub: "agent",
          room,
          pubs: ["agent"],
          subs: [user],
        });
        const started = await wavix.agent.start(
          {
            token: agentToken,
            relay: wavix.relayUrl(room),
            room,
            user,
            brain: wavix.brain,
            language,
          },
          this.signal,
        );
        agentSessionId = started.id;
        startedAt = now;
      }
      const token = await wavix.minter.mintForTransports({
        sub: user,
        room,
        pubs: [user],
        subs: ["agent"],
      });
      // A reconnect keeps the session's end: the relay caps it from its start.
      const expiresAt = new Date(
        startedAt.getTime() + VOICE_SESSION_SECONDS * 1000,
      );
      await mongo.as(viewer.id).db.voiceSessions.upsert(
        { room },
        {
          conversationId: String(conversation._id),
          ownerId: viewer.id,
          room,
          agentSessionId,
          language,
          voice: persona?.voiceId ?? null,
          startedAt,
          expiresAt,
        },
      );
      return { room, url: wavix.relayUrl(room), token, user, expiresAt };
    } catch (error) {
      if (error instanceof WavixUnavailable) throw voiceUnavailable();
      throw error;
    }
  }
}
