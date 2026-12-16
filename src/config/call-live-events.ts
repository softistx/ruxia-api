import type {
  CallLiveEvent,
  CallLiveEventInput,
  CallLiveEvents,
} from "../modules/integration/integration.calls.live";
import { callLiveEventSchema } from "../modules/integration/integration.calls.live";

// The call's live events over Redis: what the channel the wiring built offers.
export function redisCallLiveEvents(channel: {
  publish(message: {
    callId: string;
    event: CallLiveEventInput;
  }): Promise<unknown>;
  stream(key: string): AsyncGenerator<{ event: CallLiveEvent }>;
}): CallLiveEvents {
  return {
    async publish(callId, event) {
      await channel.publish({
        callId,
        event: callLiveEventSchema.parse(event),
      });
    },
    async *subscribe(callId, signal) {
      const stream = channel.stream(callId);
      const stop = () => void stream.return(undefined);
      signal.addEventListener("abort", stop);
      try {
        for await (const message of stream) yield message.event;
      } finally {
        signal.removeEventListener("abort", stop);
        await stream.return(undefined);
      }
    },
  };
}
