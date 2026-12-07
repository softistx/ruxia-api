import type { SseComment } from "@softistx/alxia";
import { invalidInput } from "../../shared/errors";
import type {
  ConversationOwner,
  ConversationsRuntime,
  RunsService,
} from "../conversations";
import { notFound } from "../conversations";
import { brainEvents, brainRequest } from "./voice.brain.rules";
import { refusalCode } from "./voice.brain.utils";

// The live voice session of a room (not expired), or undefined: whose
// conversation it was started for, and for which member.
export type BrainSessions = (
  room: string,
) => Promise<{ conversationId: string; ownerId: string } | undefined>;

export interface BrainDeps {
  owners: ConversationOwner;
  sessions: BrainSessions;
  // The runs of one member, as that member: the brain acts for the owner of
  // the conversation it was started for.
  runsOf: (ownerId: string) => Pick<RunsService, "send" | "stop" | "hear">;
  runtime: Pick<ConversationsRuntime, "stream" | "settled">;
  heartbeatMs: number;
  warn: (message: string) => void;
}

export interface BrainTurn {
  runId: string;
  ownerId: string;
}

// The voice agent's brain: a spoken turn is a message of the conversation's
// owner, answered by the persona's own run (the same runs the REST stream
// follows), and a barge-in stops that run and keeps what was written.
export class BrainService {
  constructor(private readonly deps: BrainDeps) {}

  // The checks and the start of the run. A body that is not a turn is
  // `validation.errors.invalid-input`; a room with no live session, or whose
  // conversation is deleted is `conversations.errors.not-found`. A
  // refusal of the send itself (a limit, a budget) is the answer's `error`
  // event, so it comes back as `refused`.
  async begin(
    body: unknown,
  ): Promise<{ turn: BrainTurn } | { refused: string }> {
    const parsed = brainRequest.safeParse(body);
    if (!parsed.success || parsed.data.text.trim() === "") {
      throw invalidInput([{ path: "text", code: "validation.errors.invalid" }]);
    }
    const request = parsed.data;
    const session = await this.deps.sessions(request.room);
    if (session === undefined) throw notFound();
    const owner = await this.deps.owners(session.conversationId);
    if (owner === undefined || owner.ownerId !== session.ownerId) {
      throw notFound();
    }
    const runs = this.deps.runsOf(owner.ownerId);
    // A new turn supersedes a reply still being written (the member talked
    // over it and the agent's abort has not landed yet).
    // (the agent's abort may already be stopping it: wait for the text to be
    // written before the next turn starts on it).
    if (owner.activeRunId !== null) {
      await runs.stop(owner.activeRunId);
      await this.deps.runtime.settled(owner.activeRunId);
    }
    const previous = owner.activeRunId ?? owner.activeLeafId;
    if (request.interrupted !== undefined && previous !== null) {
      await runs.hear(previous, request.interrupted.heardText);
    }
    try {
      const sent = await runs.send({
        conversationId: session.conversationId,
        text: request.text,
      });
      return { turn: { runId: sent.runId, ownerId: owner.ownerId } };
    } catch (error) {
      const code = refusalCode(error);
      if (code === undefined) throw error;
      return { refused: code };
    }
  }

  // The answer's events. A client that leaves (the agent aborting the request
  // on a barge-in) or a stream that ends before the run did stops the run,
  // which keeps the text written so far as the persona's message.
  async *stream(
    turn: BrainTurn,
    signal: AbortSignal,
  ): AsyncGenerator<
    ReturnType<typeof brainEvents.event> | SseComment,
    void,
    undefined
  > {
    let ended = false;
    try {
      for await (const item of this.deps.runtime.stream(turn.runId, {
        lastEventId: null,
        ownerId: turn.ownerId,
        signal,
        heartbeatMs: this.deps.heartbeatMs,
      })) {
        if (!("event" in item)) {
          yield item;
          continue;
        }
        if (item.event === "text-delta") {
          yield brainEvents.event("delta", { text: item.data.text });
        } else if (item.event === "done") {
          ended = true;
          yield brainEvents.event("done", {});
          return;
        } else if (item.event === "error") {
          ended = true;
          yield brainEvents.event("error", { code: item.data.error.code });
          return;
        }
      }
    } finally {
      if (!ended) await this.release(turn);
    }
  }

  private async release(turn: BrainTurn) {
    try {
      await this.deps.runsOf(turn.ownerId).stop(turn.runId);
    } catch (error) {
      this.deps.warn(`voice brain: stopping a run failed: ${String(error)}`);
    }
  }
}
