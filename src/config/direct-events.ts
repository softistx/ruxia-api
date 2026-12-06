import {
  type DirectEvent,
  type DirectEventInput,
  type DirectEvents,
  directEventSchema,
} from "../modules/social/direct.events";

// The events over Redis: what the channel the wiring built offers.
export function redisDirectEvents(channel: {
  publish(message: {
    memberId: string;
    event: DirectEventInput;
  }): Promise<unknown>;
  stream(key: string): AsyncGenerator<{ event: DirectEvent }>;
}): DirectEvents {
  return {
    async publish(memberId, event) {
      await channel.publish({
        memberId,
        event: directEventSchema.parse(event),
      });
    },
    async *subscribe(memberId, signal) {
      const stream = channel.stream(memberId);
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
