import { defineChannel } from "@softistx/redis";
import { z } from "zod";
import { directEventSchema } from "../modules/social/direct.events";

// The direct messages' live events, one stream per member: each instance
// publishes to the member's key and the one holding their stream delivers it.
export const directEvents = defineChannel({
  name: "direct.events",
  schema: z.object({ memberId: z.string(), event: directEventSchema }),
  key: (message) => message.memberId,
});
