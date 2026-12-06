import { sealerFor } from "@softistx/janus";
import { env } from "./env";

// The text of a direct message is sealed at rest, under its own purpose, with
// the same keys as the second factor and the MCP headers (`TOTP_KEYS`): no
// new secret. The message's id is the sealed value's context.
export const DIRECT_MESSAGE_PURPOSE = "ruxia/direct-message";
export const directSealer = sealerFor(env.TOTP_KEYS, DIRECT_MESSAGE_PURPOSE);
