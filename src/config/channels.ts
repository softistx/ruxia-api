import { defineChannel } from "@softistx/redis";
import { z } from "zod";
import { callLiveEventSchema } from "../modules/integration/integration.calls.live";
import { directEventSchema } from "../modules/social/direct.events";

// The direct messages' live events, one stream per member: each instance
// publishes to the member's key and the one holding their stream delivers it.
export const directEvents = defineChannel({
  name: "direct.events",
  schema: z.object({ memberId: z.string(), event: directEventSchema }),
  key: (message) => message.memberId,
});

// The live events of an integration call (hands, floor, mute, roster, end),
// one stream per call: every API instance publishes to the call's key and the
// ones holding a participant's stream deliver it.
export const callLiveEvents = defineChannel({
  name: "integration.call.live",
  schema: z.object({ callId: z.string(), event: callLiveEventSchema }),
  key: (message) => message.callId,
});
